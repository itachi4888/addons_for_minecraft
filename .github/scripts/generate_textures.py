#!/usr/bin/env python3
"""Genera texturas PNG base para entidades y equipo 3D de Fase 3 (sin deps externas)."""
import os
import struct
import zlib

RP_TEX = ".github/addon/Avatar_RP/textures"


def _chunk(ctype, data):
    c = ctype + data
    return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)


def write_png(path, width, height, pixel_fn):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # filter type 0
        for x in range(width):
            r, g, b, a = pixel_fn(x, y)
            raw.extend((r & 255, g & 255, b & 255, a & 255))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + _chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    print(f"PNG generado: {path} ({width}x{height}, {len(png)} bytes)")


def sky_bison_px(x, y):
    # Base crema de pelaje con flecha marrón en la espalda/cola y patas oscuras
    if y >= 56 and x >= 64:
        return (109, 76, 65, 255)  # patas marrones
    if 12 <= x <= 26 and 0 <= y <= 46:
        return (93, 64, 55, 255)  # flecha dorsal marrón
    if 8 <= x <= 20 and 56 <= y <= 76:
        return (78, 52, 46, 255)  # flecha en la frente
    if y >= 84:
        return (141, 110, 99, 255)  # cola marrón clara
    return (239, 235, 233, 255)  # pelaje crema


def winged_lemur_px(x, y):
    # Blanco/gris suave con alas de membrana cálida y cola anillada
    if x >= 26 and y <= 14:
        return (215, 204, 200, 255)  # membrana de alas
    if y >= 24:
        return (66, 66, 66, 255) if (y // 2) % 2 == 0 else (245, 245, 245, 255)  # cola rayada
    if 14 <= y <= 20 and x in (1, 4):
        return (67, 160, 71, 255)  # ojos verdes
    return (245, 245, 245, 255)


def air_glider_entity_px(x, y):
    # Madera de báculo + lona naranja/azafrán de los Nómadas Aire
    if x < 8:
        return (121, 85, 72, 255)  # bastón madera
    if y % 4 == 0:
        return (255, 167, 38, 255)  # franja dorada
    return (239, 108, 0, 255)  # lona naranja


def air_glider_icon_px(x, y):
    # Icono 16x16 minimalista de planeador (bastón vertical + alas naranjas)
    if x in (7, 8) and 2 <= y <= 14:
        return (121, 85, 72, 255)
    if 3 <= y <= 6 and abs(x - 7.5) <= (y - 1) * 1.4:
        return (255, 167, 38, 255) if y == 3 else (239, 108, 0, 255)
    return (0, 0, 0, 0)


def main():
    write_png(f"{RP_TEX}/entity/sky_bison.png", 128, 128, sky_bison_px)
    write_png(f"{RP_TEX}/entity/winged_lemur.png", 64, 64, winged_lemur_px)
    write_png(f"{RP_TEX}/entity/air_glider.png", 64, 32, air_glider_entity_px)
    write_png(f"{RP_TEX}/items/air_glider.png", 16, 16, air_glider_icon_px)


if __name__ == "__main__":
    main()
