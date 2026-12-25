#!/usr/bin/env python3
"""Generate and edit images with the OpenAI API. Standard library only, macOS."""

import argparse
import base64
import getpass
import json
import mimetypes
import re
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

API = "https://api.openai.com/v1"
SERVICE = "openai-api-key"
MODELS = ("gpt-image-2.6-sunburst", "gpt-image-2.6-flare")
QUALITIES = ("low", "medium", "high", "xhigh", "max")
FORMATS = {".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp"}

# USD per image, output only: (square, 1536x1024 or 1024x1536).
PRICES = {
    "low": (0.02472, 0.01992),
    "medium": (0.04347, 0.03396),
    "high": (0.05268, 0.04116),
    "xhigh": (0.09366, 0.07377),
    "max": (0.21072, 0.16464),
}
# USD per million tokens.
TEXT_IN, IMAGE_IN, IMAGE_OUT = 5.00, 8.00, 30.00


class Failure(Exception):
    pass


def check_size(size):
    match = re.fullmatch(r"(\d+)x(\d+)", size)
    if not match:
        raise Failure(f"Tamanho inválido: {size}. Use LxA, como 1536x1024.")
    w, h = int(match[1]), int(match[2])
    if w == 0 or h == 0 or w % 16 or h % 16:
        raise Failure("Largura e altura precisam ser múltiplos de 16.")
    if max(w, h) > 3840 or max(w, h) > 3 * min(w, h):
        raise Failure("O lado maior vai até 3840 e a proporção até 3:1.")
    if not 655_360 <= w * h <= 8_294_400:
        raise Failure("O total de pixels precisa ficar entre 655.360 e 8.294.400.")


def estimate(quality, size, n):
    """Official output estimate in USD, or None for sizes OpenAI does not list."""
    square, wide = PRICES[quality]
    each = {"1024x1024": square, "1536x1024": wide, "1024x1536": wide}.get(size)
    return None if each is None else each * n


def actual_cost(usage):
    """Cost in USD from the response's usage, or None if it lacks the fields."""
    try:
        details = usage["input_tokens_details"]
        return (
            details["text_tokens"] * TEXT_IN
            + details["image_tokens"] * IMAGE_IN
            + usage["output_tokens"] * IMAGE_OUT
        ) / 1_000_000
    except (KeyError, TypeError):
        return None


def output_paths(out, n):
    out = Path(out).expanduser()
    if out.suffix.lower() not in FORMATS:
        raise Failure("A saída precisa terminar em .png, .jpg ou .webp.")
    paths = [out] if n == 1 else [out.with_stem(f"{out.stem}-{i}") for i in range(1, n + 1)]
    for path in paths:
        if path.exists():
            raise Failure(f"Já existe: {path}. Escolha outro nome.")
    return paths


def read_key():
    found = subprocess.run(
        ["security", "find-generic-password", "-s", SERVICE, "-w"],
        capture_output=True, text=True,
    )
    key = found.stdout.strip()
    if found.returncode or not key:
        raise Failure(f"Não consegui ler a chave no Keychain (item {SERVICE}).")
    return key


def parse_key(text):
    match = re.search(r"^\s*(?:OPENAI_API_KEY\s*=\s*)?[\"'`]?(sk-[A-Za-z0-9_-]{20,})[\"'`]?\s*$", text, re.M)
    if not match:
        raise Failure("Não achei uma chave (sk-...) no arquivo. Ele foi salvo?")
    return match[1]


def import_key(path):
    key = parse_key(Path(path).expanduser().read_text())
    # Through stdin, so the key never shows up in the process list.
    command = f'add-generic-password -U -a "{getpass.getuser()}" -s {SERVICE} -w "{key}"\n'
    subprocess.run(["security", "-i"], input=command, capture_output=True, text=True)
    if read_key() != key:
        raise Failure("O Keychain não guardou a chave.")
    print(f"Chave guardada no Keychain (item {SERVICE}).")


def multipart(fields, files):
    boundary = uuid.uuid4().hex
    body = b""
    for name, value in fields.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    for name, path in files:
        kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        # A neutral file name: the real one may say something about the project.
        body += (
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; '
            f'filename="image{path.suffix.lower()}"\r\nContent-Type: {kind}\r\n\r\n'
        ).encode() + path.read_bytes() + b"\r\n"
    return body + f"--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


def call(path, key, body=None, content_type=None):
    headers = {"Authorization": f"Bearer {key}"}
    if content_type:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(API + path, data=body, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=590) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        # The 401 body repeats part of the key, so it is never printed.
        if error.code == 401:
            raise Failure("A OpenAI recusou a chave (401).") from None
        try:
            detail = json.load(error)["error"]
            message = f"{detail.get('code') or detail.get('type')}: {detail.get('message')}"
        except (ValueError, KeyError, TypeError, AttributeError):
            message = error.reason
        request_id = error.headers.get("x-request-id", "sem id")
        raise Failure(f"Erro {error.code} da OpenAI: {message} [{request_id}]") from None
    except (urllib.error.URLError, TimeoutError) as error:
        raise Failure(f"Sem resposta da OpenAI: {getattr(error, 'reason', error)}") from None


def run_image(args):
    if args.prompt_file:
        prompt = Path(args.prompt_file).expanduser().read_text().strip()
    else:
        prompt = args.prompt.strip()
    if not prompt:
        raise Failure("O prompt está vazio.")
    if not 1 <= args.n <= 10:
        raise Failure("--n vai de 1 a 10.")
    check_size(args.size)
    paths = output_paths(args.out, args.n)
    output_format = FORMATS[paths[0].suffix.lower()]
    if args.background == "transparent" and output_format == "jpeg":
        raise Failure("Fundo transparente precisa de .png ou .webp.")

    files = []
    if args.command == "edit":
        files = [("image[]", Path(p).expanduser()) for p in args.image]
        if args.mask:
            files.append(("mask", Path(args.mask).expanduser()))
        for _, path in files:
            if not path.is_file():
                raise Failure(f"Não achei a imagem: {path}")

    cost = estimate(args.quality, args.size, args.n)
    print(f"{args.n} imagem(ns), {args.size}, {args.quality}, {args.model}")
    print("Custo estimado: " + (f"US$ {cost:.3f}" if cost is not None else "sem tabela oficial para este tamanho")
          + " (só a saída; o prompt e as imagens enviadas somam um pouco)")
    if args.dry_run:
        return

    fields = {
        "model": args.model, "prompt": prompt, "size": args.size, "quality": args.quality,
        "background": args.background, "output_format": output_format, "n": args.n,
    }
    if files:
        body, content_type = multipart(fields, files)
        result = call("/images/edits", read_key(), body, content_type)
    else:
        result = call("/images/generations", read_key(), json.dumps(fields).encode(), "application/json")

    paths[0].parent.mkdir(parents=True, exist_ok=True)
    for path, item in zip(paths, result["data"]):
        with path.open("xb") as file:
            file.write(base64.b64decode(item["b64_json"]))
        print(f"Gravada: {path}")
    if len(result["data"]) < args.n:
        print(f"Atenção: a API devolveu {len(result['data'])} de {args.n} imagens.")
    spent = actual_cost(result.get("usage"))
    if spent is not None:
        print(f"Custo real: US$ {spent:.4f}")


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("generate", "edit"):
        command = commands.add_parser(name)
        prompt = command.add_mutually_exclusive_group(required=True)
        prompt.add_argument("--prompt")
        prompt.add_argument("--prompt-file")
        command.add_argument("--out", required=True)
        command.add_argument("--model", choices=MODELS, default=MODELS[0])
        command.add_argument("--quality", choices=QUALITIES, default="medium")
        command.add_argument("--size", default="1024x1024")
        command.add_argument("--background", choices=("auto", "opaque", "transparent"), default="auto")
        command.add_argument("--n", type=int, default=1)
        command.add_argument("--dry-run", action="store_true")
        if name == "edit":
            command.add_argument("--image", action="append", required=True)
            command.add_argument("--mask")
    key = commands.add_parser("key").add_subparsers(dest="action", required=True)
    key.add_parser("check")
    key.add_parser("import").add_argument("file")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        if args.command != "key":
            run_image(args)
        elif args.action == "import":
            import_key(args.file)
        else:
            call(f"/models/{MODELS[0]}", read_key())
            print(f"Chave válida, com acesso a {MODELS[0]}.")
    except (Failure, OSError) as error:
        print(f"Erro: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
