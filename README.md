# Garage Explorer

A local 3D guide to where the parts of one car are: its systems, their
assemblies and parts, how they fit together and what tends to fail. It runs on
your own PC, in a browser, and sends nothing anywhere.

It comes with one sample car, a 2006 Porsche 911 Carrera S Cabriolet (997.1).
Add a service manual you have the right to use and it also shows procedures,
torque values, part numbers, diagrams and fault codes beside each part. Add
your own maintenance record and it shows what has been done to your car.

**Read this first**

- This is a hobby project. It is not affiliated with, endorsed by or
  connected to Porsche in any way. "Porsche", "911" and "Carrera" are used only
  to say which car the sample describes.
- **Part locations are approximate.** Parts are simple stand-in shapes placed
  by hand. A shape shows roughly where a part is, not its real form or exact
  position.
- **Verify torque values and all safety-critical work against an official
  service manual.** Nothing here replaces one. Anything in the sample that did
  not come from a manual is marked "general knowledge — verify"; treat it as a
  starting point, not as a fact.
- No service manual is included, and none can be shared through this project.

## Start

**[docs/SETUP.md](docs/SETUP.md)** takes a Windows PC from a fresh download to
the running sample in a few commands (Python and Node.js are the only things to
install). It then covers adding a manual, adding your own records and starting
another car.

## What you get

| | Without a manual | With a manual | With your own records |
|---|---|---|---|
| The car in 3D: 12 systems, their assemblies, about a hundred placed parts | yes | yes, plus several hundred more parts in lists | yes |
| Where each part is, in words | yes | yes, with links to the cited pages | yes |
| Symptoms and known weak points | yes | yes, plus fault codes | plus your open issues |
| Procedures, torques, part numbers, diagrams, manual search | no | yes | yes |
| Service status, checklist, reminders, history, invoice scans | no | no | yes |

## Limits

- **One manual layout.** The parser reads an offline manual saved as numbered
  web pages (SETUP.md, section 3). PDFs, carmakers' own service sites and other
  exports would each need a new parser.
- **The parts map is hand-made.** Nothing generates it, and for a new car it is
  by far the largest job. No CAD or 3D-scan conversion.
- **One record layout.** The maintenance-record reader expects the layout it
  was written for (SETUP.md, section 4).
- **Windows** is what it was built and tested on.
- **Local only.** The server listens on your PC. Do not put it on the public
  internet, and never publish a manual through it.

## Licences

Three different licences apply. The MIT licence covers the code only.

| What | Licence |
|---|---|
| The code: `app/` (except `app/public/models/`), `ingest/`, `scripts/`, `docs/`, and `cars/997/car.json` and `cars/997/diagnose_map.json` | [MIT](LICENSE) |
| The body model in `app/public/models/speedster/` | **CC BY-NC-SA 4.0**, by Ddiaz Design. Included unmodified with its own `license.txt`. Non-commercial use only. |
| `cars/997/physical_map.json`, `cars/997/shapes.json`, `cars/997/body.json` | **CC BY-NC-SA 4.0**. They hold values measured from that model; [cars/997/LICENSE.md](cars/997/LICENSE.md) says which, and what was changed. |

The model's credit, as its author asks for it:

> This work is based on "2011 Porsche 911 Speedster (997-2)" (https://sketchfab.com/3d-models/2011-porsche-911-speedster-997-2-e8a72dded43d4e67b470db16b9ebdc92) by Ddiaz Design (https://sketchfab.com/ddiaz-design) licensed under CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)

Because of the model and the three files measured from it, the sample car as a
whole may only be used non-commercially. To use the code without that limit,
remove `app/public/models/speedster/` and supply your own car folder.

The sample's map cites page numbers of one particular service manual for this
car. To sort that manual's pages it also lists the manual's own section and
component names (short titles such as "Brake Pad" or "Water Pump"), in the
manual's order. It holds no procedures, specifications, other prose or
pictures from the manual.

## Layout

| Path | What |
|---|---|
| `config.sample.json` | Copied to `config.json` in SETUP.md. `CAR_DIR` (the car folder), `MANUAL_DIR`, and where generated data and the app's own files go. Paths are relative to the config file unless absolute. The environment variable `EXPLORER_CONFIG` names another config file, for a second car |
| `cars/997/` | Everything hand-authored about the sample car. The app and the scripts hold nothing car-specific of their own |
| `cars/997/car.json` | The app's name and the few words that differ from car to car: make, model generation, engine. Optional: `driverSide`, `views` (changes to the default camera views) and `manual` (how the maker writes part and tool numbers, as regular expressions, and the words a manual's cover must contain) |
| `cars/997/physical_map.json` | Car dimensions, the systems and assemblies, a stand-in shape for every placed part, and the rules that assign manual sections to systems |
| `cars/997/diagnose_map.json` | Symptoms with their candidate parts, known weak points, and the wording that links fault-code charts to parts |
| `cars/997/shapes.json`, `body.json` | Optional. Shapes only this car has, and its drawn body. Without them the app draws plain generic versions |
| `ingest/check_manual.py` | Checks a manual folder and says in plain words what it found |
| `ingest/ingest_manual.py` | Parses every manual page into `data/manual_tree.json` |
| `ingest/build_hierarchy.py` | Joins the manual with the physical map into `data/hierarchy.json`; reports what is unmapped or misplaced in `data/hierarchy_report.md` |
| `ingest/build_my_car.py` | Builds `data/diagnose.json`, and from your own record `data/my_car.json` |
| `app/` | Vite + React + react-three-fiber app, plus the small local server in `app/server/` |
| `docs/PHONE.md`, `scripts/` | Using it on a phone or tablet in the garage; starting the server at logon |

Everything under `data/`, `state/` and `exports/` is generated or written by
the running app, and is ignored by git, as are `config.json`, a `manual/`
folder and a `my-car/` folder: they are yours, not part of the project.

## Car coordinates

All positions in `physical_map.json` are millimetres:

- `x` rearward from the front-axle centre line (the front bumper is negative)
- `y` toward the car's left as seen from the driver's seat
- `z` up from the ground

Shapes are `box` (`center`, `size`), `cyl` (`center`, `axis`, `radius`, `length`),
`tube` (`path`, `radius`) or `wheel`; an optional `form` picks a more detailed
stand-in (`app/src/scene/mech.ts`). Every shape and every location statement
has a `source`: `{"kind": "manual", "pages": [...]}` or `{"kind": "general"}`.
The app shows the first as a link to the manual page and the second as
"general knowledge — verify". With a manual, `build_hierarchy.py` fails if a
cited page does not exist.

After editing the map, run `build_hierarchy.py` again and reload the app.
`ingest\format_map.py` rewrites the map in its house style (one shape or rule per line).

## Assemblies and parts

A system can list `assemblies`. Each assembly names the manual components that
belong to it (`components`), may have shapes of its own, and may place
individual parts (`parts`: a `location`, `shapes`, and `aliases` used to find
procedure steps that mention the part).

A manual files the same component under several categories, so a part is one
component name inside one system: all copies are merged, identical pages are
kept once, and their torques, part numbers, labor times, tools and diagrams are
collected on the part. `componentHome` at the top of the map moves a component
name to another system when the manual files it somewhere misleading.

Parts without shapes are not drawn; the card says so and the 3D view stays on
the assembly. Nothing is given an invented position.

An assembly claims components by name (`components`) or by manual path prefix
(`paths`); anything left over lands in the system's "general" group, and the
build report lists it. Other keys at the top of the map:

- `notFittedComponents`: component names that are not on this car wherever the
  manual files them. Together with the `notFitted` rules in `manualMap`, these
  end up in each system's "Not fitted to this car" group: searchable, never drawn.
- `variants`: headings in the manual's parts and labor tables ("With Ceramic
  Brakes", "Auto Trans") and whether they apply to this car. Rows that do not
  are kept but dimmed.
- `reference`: where the non-physical manual categories go (service schedule,
  specifications, wiring diagrams, bulletins, fault codes).

The sample describes one particular car's factory configuration (six-speed
manual, no navigation, and so on). For a car with other options, edit
`variants`, `notFittedComponents` and the `notFitted` rules.

## Replacing the body

The body model is described under `vehicle` in the car's `physical_map.json`:

```json
"bodyModel": {
  "url": "/models/speedster/scene.gltf", "label": "997.2 model", "credit": "...",
  "yawDeg": -90, "fit": "wheels", "wheelMaterials": ["P_Tire"],
  "hideMaterials": ["P_Tire", "P_Chrome_Texture"], "paint": {"material": "P_CarPaint", "color": "#0e0f11"},
  "offset": [0, 0, 0]
}
```

- `yawDeg` turns it so its nose points to the front.
- `fit: "wheels"` scales it so the centres of the meshes in `wheelMaterials`
  sit on the car's axles. Without it the model is scaled to the car's length.
- `hideMaterials` hides the model's own wheels so the app's stay clickable;
  `paint` recolours one material; `offset` nudges it (mm, car axes).

The **Shell** button (`G`) switches between the model and the body the app
draws itself. A missing model file falls back to the drawn body. Put another
model under `app/public/models/` (glTF) and check its licence before you share it.

## Keyboard

`/` search · `Esc` back one level · `E` explode ·
`B` body ghost/solid/hidden · `L` labels ·
`M` My car · `D` Diagnose · `S` status colours · `W` weak points ·
`G` drawn body / body model.
