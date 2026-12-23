#!/usr/bin/env python3
"""Empaqueta las fuentes de .github/addon/ en Avatar_Four_Elements_PE.mcaddon.

Formato Bedrock: un .mcaddon es un ZIP que contiene Avatar_BP.mcpack y
Avatar_RP.mcpack; a su vez cada .mcpack es un ZIP con manifest.json en la
raíz. No se incluye ningún archivo de página web ni código TypeScript.
"""

import io
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / ".github" / "addon"
OUT = ROOT / "Avatar_Four_Elements_PE.mcaddon"


def zip_folder(folder: Path) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                zf.write(path, path.relative_to(folder).as_posix())
    return buffer.getvalue()


def main() -> None:
    bp = SRC / "Avatar_BP"
    rp = SRC / "Avatar_RP"
    for pack in (bp, rp):
        if not (pack / "manifest.json").is_file():
            raise SystemExit(f"Falta manifest.json en {pack}")

    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("Avatar_BP.mcpack", zip_folder(bp))
        zf.writestr("Avatar_RP.mcpack", zip_folder(rp))

    print(f"Generado {OUT.name} ({OUT.stat().st_size} bytes) desde .github/addon/")


if __name__ == "__main__":
    main()
