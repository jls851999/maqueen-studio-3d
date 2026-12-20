# Maqueen Studio 3D — BBC micro:bit, DFRobot Maqueen Lite V4.2 & Gamepad Simulator

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-06b6d4.svg)](https://jls851999.github.io/maqueen-studio-3d/)
&nbsp;·&nbsp; [🇫🇷 Version française](README.md)

![Maqueen Studio 3D Preview](social-preview.png)

A physically accurate 3D web simulator for programming multiple **BBC micro:bit V2** boards inside **Microsoft MakeCode** (Blocks, TypeScript/JavaScript, and Python), testing a **DFRobot Maqueen Lite V4.2** robot and **DFR0536 V4.0 Gamepad**, and exporting a genuine **Universal `.hex`** file ready to flash onto real hardware without changes.

👉 **Launch directly online:** **https://jls851999.github.io/maqueen-studio-3d/**

**Free, open source, no installation, no account required, and zero data collected** — built for middle/high school STEM & CS teachers, students, and robotics clubs.

---

## Key Features

- **Integrated Official Microsoft MakeCode IDE** (`controller=1`) + **Direct Code Editor (TS / Python)** synced with a local asynchronous micro:bit runtime (`basic`, `input`, `led`, `pins`, `radio`, `music`, `serial`, `neopixel`, `maqueen`, `gamePad`, `joystickbit`).
- **Multi-micro:bit & Shared Virtual Radio Bus**: program and run several boards simultaneously (e.g., Maqueen #1 + Gamepad #2 + additional boards) with a live radio packet monitor.
- **Universal Hex (`.hex`) Import & Export**: built-in PXT source extractor with local LZMA decompression plus official MakeCode ARM compilation for flashing real micro:bit boards.
- **High-Fidelity 3D Scene (Three.js)**: millimeter-accurate Maqueen Lite V4.2 (`81 × 85 × 44 mm`), animated drive wheels, dynamic 5×5 LED matrix, clickable 3D A/B/Touch Logo/Reset buttons, mouse drag-and-rotate placement, 4 camera modes (`Orbit`, `Chase`, `Top-Down`, `FPV`), headlights, NeoPixel P15 underglow, HC-SR04 ultrasonic cone, and live under-nose IR sensor zoom PIP.
- **Calibrated 240 Hz Fixed-Timestep Physics Engine**: real total mass (`127.5 g`), yaw inertia ($I_z$), N20 PWM deadzone (`< 24`), motor lag ($\tau_m = 65\text{ ms}$), lateral tire slip in sharp high-speed turns, motor asymmetry, and 3D obstacle collisions (live-tunable sliders).
- **Interactive DFR0536 V4.0 Gamepad Console**: 2-axis analog joystick (`P1`/`P2`) + `Z` push button (`P8`), 4 colored buttons (`C/P13`, `D/P14`, `E/P15`, `F/P16`), `L`/`R` shoulder triggers, `P12` vibration motor, keyboard controls (`WASD`/Arrows + `1–4` + `Q/E` + `Space`), and **Web Gamepad API** support (USB/Bluetooth controllers).
- **3D Track & Obstacle Editor**: 6 built-in tracks, Freehand Brush, Straight Line, Bézier Curve, Eraser, adjustable line width (`10–35 mm`), custom PNG/JPG track image import, 3D obstacle placement, and JSON export/import.

---

## Ready-to-Run Presets (1-Click)

1. **Smart Line Follower**: tracks black lines (`0 = black`, `1 = white`) with lost-line direction memory, turn headlights, RGB NeoPixels, and Turbo mode (press `Button A` on the 3D micro:bit).
2. **Radio Remote Control + Maqueen Duo**: proportional radio driving (Group 1) using the on-screen Gamepad, keyboard, or a real USB/Bluetooth controller.
3. **Autonomous Ultrasonic Obstacle Avoidance (HC-SR04)**: multi-ray ±15° ultrasonic sensing, reverse, WebAudio buzzer alert, and 3D obstacle avoidance.

---

## Running Locally

```bash
git clone https://github.com/jls851999/maqueen-studio-3d.git
cd maqueen-studio-3d

# Linux / macOS
./start.sh
# or
python3 -m http.server 8080 --bind 127.0.0.1

# Windows: double-click start.bat
```

Then open `http://127.0.0.1:8080` in Chrome, Edge, or Firefox.

---

## Technical Documentation

Exact hardware specifications, MakeCode extension signatures (`DFRobot/pxt-maqueen`, `DFR0536 V4.0`), and the full calibrated physics table are documented in [specs_research.md](specs_research.md).

---

## Contributing

Teachers, educators, students, and robotics club mentors are warmly invited to help improve **Maqueen Studio 3D**!
If you spot a bug, want a new classroom preset/track, or have ideas for teaching micro:bit & Maqueen in class, please [open an issue on GitHub](https://github.com/jls851999/maqueen-studio-3d/issues) or submit a pull request.

## License

Released under the **MIT License** — see [LICENSE](LICENSE).
