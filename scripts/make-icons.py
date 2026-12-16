"""Genera los iconos: un disco de pesa amarillo (el de 15 kg) sobre negro. Uso: npm run icons"""
from PIL import Image, ImageDraw

def draw(size, safe):
    s = 4                                   # un solo dibujo grande reducido: bordes limpios
    n = size * s
    img = Image.new("RGB", (n, n), "#000000")
    d = ImageDraw.Draw(img)
    c, r = n / 2, n * safe / 2
    def circle(radius, fill):
        d.ellipse([c - radius, c - radius, c + radius, c + radius], fill=fill)
    circle(r, "#FFD23F")                    # disco
    circle(r * 0.80, "#E0B52B")             # borde interior
    circle(r * 0.74, "#FFD23F")
    circle(r * 0.26, "#000000")             # agujero
    circle(r * 0.17, "#FFD23F")             # collarín
    circle(r * 0.07, "#000000")
    return img.resize((size, size), Image.LANCZOS)

for name, size, safe in [("icon-192", 192, 0.78), ("icon-512", 512, 0.78),
                         ("apple-touch-icon", 180, 0.78), ("icon-maskable-512", 512, 0.62)]:
    draw(size, safe).save(f"public/{name}.png")
