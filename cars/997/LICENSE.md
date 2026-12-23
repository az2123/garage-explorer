# Licence of the files in this folder

The code of this project is under the MIT licence. **Three files in this
folder are not.** They hold numbers measured from, or fitted to, a third-party
3D model, so they carry that model's licence:
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
(CC BY-NC-SA 4.0). You must credit the model's author, you may not use them
commercially, and anything you build on them must carry the same licence.

## Credit

This work is based on "2011 Porsche 911 Speedster (997-2)" (https://sketchfab.com/3d-models/2011-porsche-911-speedster-997-2-e8a72dded43d4e67b470db16b9ebdc92) by Ddiaz Design (https://sketchfab.com/ddiaz-design) licensed under CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)

The model itself is in `app/public/models/speedster/`, unmodified, with the
`license.txt` it was downloaded with.

## Which files, and what was changed

None of these files contains the model's geometry or textures. They contain
numbers taken from it and reworked by hand into this project's own formats:

| File | What comes from the model |
|---|---|
| `shapes.json` | The door table (how far the skin tucks in by height, corner radii, rear slant), the headlight outline and the tail-light band and surface were measured on the model and reduced to a few key values each. The other tables (spoiler, belt drive, chain tensioners) are not from it. |
| `physical_map.json` | The front and rear overhangs under `vehicle` were measured on the model. The positions and sizes of the stand-in shapes for the lights, doors, seats, dashboard, steering wheel, console, radiators and other parts near the body surface were adjusted by eye until they sat inside it. `vehicle.bodyModel` names the model's file and materials. Everything else in the file (systems, assemblies, locations, page citations, manual rules) is not from it. |
| `body.json` | The drawn body is a hand-made loft, but its proportions were tuned beside the model and it uses the overhangs above, so it is treated the same way. |

`car.json` and `diagnose_map.json` hold nothing from the model and are under
the MIT licence with the code.
