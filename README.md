# Maqueen Studio 3D — Simulateur BBC micro:bit, DFRobot Maqueen Lite V4.2 & Gamepad

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Démo%20en%20ligne-GitHub%20Pages-06b6d4.svg)](https://jls851999.github.io/maqueen-studio-3d/)
&nbsp;·&nbsp; [🇬🇧 English version](README.en.md)

![Aperçu Maqueen Studio 3D](social-preview.png)

Simulateur web 3D physiquement fidèle pour programmer plusieurs cartes **BBC micro:bit V2** dans **Microsoft MakeCode** (Blocs, TypeScript/JavaScript et Python), tester un robot **DFRobot Maqueen Lite V4.2** et une **télécommande Gamepad DFR0536 V4.0**, puis exporter directement un fichier **Universal `.hex`** flashable sur un vrai micro:bit.

👉 **Accès direct en ligne :** **https://jls851999.github.io/maqueen-studio-3d/**

**Gratuit, open source, sans installation ni compte, aucune donnée collectée** — pensé pour les profs de technologie et de SNT, les élèves et les clubs de robotique.

---

## Fonctionnalités principales

- **IDE Microsoft MakeCode Officiel intégré** (`controller=1`) + mode **Code Direct (TS / Python)** synchronisé avec un runtime asynchrone local (`basic`, `input`, `led`, `pins`, `radio`, `music`, `serial`, `neopixel`, `maqueen`, `gamePad`, `joystickbit`).
- **Multi-micro:bit & Bus Radio Virtuel partagé** : gérez plusieurs cartes simultanément (ex. Maqueen #1 + Télécommande Gamepad #2 + cartes additionnelles) avec moniteur de paquets radio en temps réel.
- **Import / Export Universal Hex (`.hex`)** : décodeur/encodeur PXT avec décompression LZMA locale + compilation ARM officielle via MakeCode pour flasher un vrai micro:bit sans modification.
- **Scène 3D Haute Fidélité (Three.js)** : Maqueen Lite V4.2 aux proportions millimétriques (`81 × 85 × 44 mm`), roues motrices animées, matrice 5×5 LEDs dynamique, boutons A/B/Logo/Reset cliquables en 3D, déplacement à la souris, 4 caméras (`Orbite`, `Suivi`, `Dessus`, `FPV`), phares, halo NeoPixel P15, cône ultrason HC-SR04 et micro-zoom capteurs IR sous le nez.
- **Moteur Physique Calibré (240 Hz fixe)** : masse réelle (`127,5 g`), moment d'inertie ($I_z$), zone morte PWM (`< 24`), temps de réponse N20 ($\tau_m = 65\text{ ms}$), adhérence/dérive latérale en virage rapide, asymétrie moteurs et collisions 3D (paramètres réglables en direct).
- **Télécommande Interactive DFR0536 V4.0** : joystick analogique 2 axes (`P1`/`P2`) + clic `Z` (`P8`), 4 boutons colorés (`C/P13`, `D/P14`, `E/P15`, `F/P16`), gâchettes `L`/`R`, vibreur `P12`, raccourcis clavier (`WASD`/`ZQSD`/Flèches + `1–4` + `Q/E` + `Espace`) et support **Web Gamepad API** (manettes USB/Bluetooth).
- **Éditeur de Piste & Obstacles 3D** : 6 circuits pré-construits, Pinceau, Ligne, Courbe de Bézier, Gomme, largeur de ligne réglable (`10–35 mm`), import d'image PNG/JPG, placement d'obstacles 3D et export/import JSON.

---

## Programmes d'exemple prêts à tester (1 clic)

1. **Suivi de ligne intelligent** : suivi de ligne noire (`0 = noir`, `1 = blanc`) avec mémoire de perte de ligne, phares directionnels, LEDs RGB et mode Turbo (`Bouton A` sur le micro:bit 3D).
2. **Duo Radio Télécommande + Maqueen** : pilotage proportionnel radio (Groupe 1) depuis la télécommande interactive, le clavier ou une manette USB/Bluetooth.
3. **Évitement d'obstacles autonome (HC-SR04)** : mesure ultrason multi-rayons (±15°), recul, klaxon buzzer WebAudio et contournement d'obstacles 3D.

---

## Exécution locale

```bash
git clone https://github.com/jls851999/maqueen-studio-3d.git
cd maqueen-studio-3d

# Linux / macOS
./start.sh
# ou
python3 -m http.server 8080 --bind 127.0.0.1

# Windows : double-cliquez sur start.bat
```

Ouvrez ensuite `http://127.0.0.1:8080` dans Chrome, Edge ou Firefox.

---

## Documentation technique

Les spécifications matérielles exactes, signatures d'API (`DFRobot/pxt-maqueen`, `DFR0536 V4.0`) et le tableau complet de calibrage physique sont détaillés dans [specs_research.md](specs_research.md).

## Licence

Distribué sous licence **MIT** — voir [LICENSE](LICENSE).
