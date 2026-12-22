# Senorita — A Cinematic 3D Particle Birthday Surprise

A directed, scroll-driven birthday experience. Her photograph is **not faded in** — it is rebuilt from
thousands of glowing particles whose colours and positions are sampled from the actual pixels of the picture.

```
senorita-birthday/
├── index.html            markup for every scene
├── style.css             design tokens, glassmorphism, typography, responsive rules
├── script.js             Three.js particle engine, timeline, scenes, confetti/sparks
├── vendor/               Three.js (bundled, so no CDN is needed for the 3D)
├── assets/
│   ├── birthday-photo.jpg    ← her photograph
│   └── background-music.mp3  ← optional (not included)
└── README.md
```

## Run it locally

The page reads the photograph's pixels through a canvas, and uses ES modules, so browsers
require it to be served over `http://` (double-clicking `index.html` will not work).

```bash
cd senorita-birthday
python3 -m http.server 8000        # or:  npx serve .
```

Then open **http://localhost:8000**. (Google Fonts need an internet connection; without it the
page falls back to system serif/script fonts and everything else still works.)

To share it, upload the whole folder to any static host (GitHub Pages, Netlify, Vercel, Cloudflare Pages…).

## The experience

| # | Scene | What happens |
|---|-------|--------------|
| 1 | Opening | Midnight gradient, drifting dust, letter-by-letter line, **Open Your Surprise ✨** |
| 2 | Reconstruction | Scattered 3D particles → spiral in from every depth → face forms first → photo resolves sharp inside a glowing frame, with a few lights left floating |
| 3 | Greeting | "Happy Birthday to You, Senorita! ❤️" types in, hearts/stars drift, gentle confetti |
| 4 | Messages | Scroll — six glass cards appear one at a time (fade + slide + blur-to-focus) |
| 5 | Cake | SVG three-tier cake, flickering flames, **Make a Wish ✨** → particle explosion + wish line |
| 6 | Finale | Final lines, golden light, confetti cannons, **Replay Your Surprise ↻** (restarts everything) |

## Change the photograph

Replace `assets/birthday-photo.jpg` with any image (same file name). Any aspect ratio works —
particles and the photo plane adapt automatically and the picture is never stretched.
To use a different file name or folder, edit `CONFIG.photo` at the top of `script.js`.
Square or portrait photos with the face near the centre look best (the centre assembles first).

## Optional music

Drop an audio file you have the rights to at `assets/background-music.mp3`.
A mute/unmute button then appears in the top-right corner. Music never autoplays; it starts only when
the visitor presses the button, and fades in smoothly. If the file is absent, the button is simply hidden.
(No music is bundled — nothing copyrighted is embedded.)

## Tuning (all in `script.js`)

- `CONFIG.timing` – length of each phase of the reconstruction (seconds).
- `detectQuality()` – particle counts per device tier (≈8k on low-end phones up to ≈32k on strong desktops).
- Colours live in `:root` in `style.css` (and `PALETTE` in `script.js` for the particles).
- Message texts are plain HTML in `index.html`.

## Performance & accessibility

- One `requestAnimationFrame` loop; all particle motion runs on the GPU (vertex shader).
- Particle count and pixel ratio scale with device capability; if frames drop, resolution is lowered automatically.
- Canvases resize correctly; resources are disposed on page hide.
- `prefers-reduced-motion`: letters fade instead of sliding, no confetti/sparks/letterbox bars/parallax, shorter timings.
- If WebGL is unavailable, the photograph is shown with a simple fade and the rest of the page still works.
- Keyboard focus styles on all buttons; real text is exposed to screen readers while letters animate.

Three.js is MIT-licensed (see `vendor/three-LICENSE`).
