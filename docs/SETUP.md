# Setting it up

For a Windows PC with a fresh download of this folder. Every command runs in
PowerShell from the folder you downloaded (the one that holds `README.md`).

The app runs on your own PC and nothing is sent anywhere. It starts with the
sample car, a 2006 Porsche 911 Carrera S Cabriolet (997.1), and needs neither a
service manual nor your own records to open.

## 1. What to install

- **Python 3.11 or newer** (python.org). Tick "Add python.exe to PATH" in the installer.
- **Node.js 22 or newer** (nodejs.org, the LTS installer).

In PowerShell use `npm.cmd`, not `npm`: many PCs block npm's PowerShell wrapper.

## 2. Open the 997 sample

```powershell
Copy-Item config.sample.json config.json -Force
```

```powershell
python -m venv ingest\.venv; ingest\.venv\Scripts\pip install -r ingest\requirements.txt
```

```powershell
ingest\.venv\Scripts\python ingest\build_hierarchy.py
```

```powershell
ingest\.venv\Scripts\python ingest\build_my_car.py
```

```powershell
npm.cmd install --prefix app
```

```powershell
npm.cmd run build --prefix app
```

```powershell
node app\server\server.mjs
```

Then open http://127.0.0.1:8997/ in a browser. Ctrl+C in PowerShell stops the
server; start it again with the last command whenever you want the app.

What you get: the car in 3D with its twelve systems, their assemblies, the 106
parts the map places, where each one is, and a Diagnose tab with symptoms and
the known weak points of the 997.1. The home panel says no manual is added.
Page numbers such as "Manual p. 4762" are references into the service manual
this sample was written against; they become links once that manual is added.

The body you see first is a third-party 3D model of a 997.2 Speedster, in
`app\public\models\speedster\`. It is not covered by the code's licence: it is
CC BY-NC-SA 4.0, non-commercial, and its author must be credited (README,
"Licences"). The Shell button switches to a body the app draws itself from
the car's dimensions. If the model folder is removed, the drawn body is
simply used instead; build the data again after adding or removing a model.

## 3. Add a service manual

A manual adds procedures, torque values, part numbers, diagrams, fault codes,
manual search and several hundred more parts.

Use a manual you have the right to use. The parser reads **one layout**: an
offline manual saved as web pages and unzipped into a folder that holds

```
index.html      the manual's own start page
pages\          one numbered file per page: 1.html, 2.html, 3.html, ...
images\         the pictures the pages show
```

where page 1 is the cover (it names the vehicle) and pages 2 and 3 are the two
contents pages everything else hangs from. Carmakers' own service sites, PDFs
and other exports use other layouts; each would need a new parser
(`ingest/ingest_manual.py` is the one to copy).

1. Put the folder anywhere. It is only ever read, never changed or copied.
2. In `config.json`, set `"MANUAL_DIR"` to that folder (for example
   `"D:/manuals/my-997"`; a path relative to `config.json` also works, and the
   default is a folder called `manual` next to it).
3. Check it:

   ```powershell
   ingest\.venv\Scripts\python ingest\check_manual.py
   ```

   It says in plain words what it found, what is missing, and whether the
   manual is for the same car as the map. A manual for a different car is
   refused: its pages would be attached to the wrong parts. You can also check
   any folder before touching `config.json`:
   `ingest\.venv\Scripts\python ingest\check_manual.py D:\manuals\my-997`.
4. Build the data again, now three steps (about a minute), and restart the server:

   ```powershell
   ingest\.venv\Scripts\python ingest\ingest_manual.py
   ```

   ```powershell
   ingest\.venv\Scripts\python ingest\build_hierarchy.py
   ```

   ```powershell
   ingest\.venv\Scripts\python ingest\build_my_car.py
   ```

The 997 map cites page numbers of one particular manual for this car. With a
different edition, `build_hierarchy.py` lists every cited page that does not
exist; those citations in `cars/997/` then need correcting by hand.

## 4. Add your own records

Optional. It adds the "My car" tab (service status, plan, intervals, history,
invoice scans) and your car's open issues to Diagnose. It takes three things:

- **A maintenance record**: one Markdown file. `build_my_car.py` reads the
  layout of the record this app was written for: numbered sections (overview
  and mileage, modifications, a status table, an oil log, wheels, a service
  plan, priorities, intervals and so on). It is not a general importer. A
  record laid out differently needs `read_record` in `ingest/build_my_car.py`
  changed to match.
- **Scans** (optional): a folder of invoice images with a `_transcription.md`
  beside them.
- **Your car's folder**, for example `my-car\`, with hand-written JSON:
  - `my_car_map.json` (required): which parts each line of your record is about.
  - `diagnose_map.json` (optional): your open and resolved issues, and what
    your car's history adds to the model's symptoms and weak points.
  - `physical_map.json` (optional): notes on what is fitted in place of factory parts.

  Each file's `about` line and the docstrings at the top of
  `ingest/build_my_car.py` and `ingest/build_hierarchy.py` describe the fields.

Then add to `config.json`:

```json
"MY_CAR_DIR": "my-car",
"RECORD_FILE": "My_Maintenance_Record.md",
"SCANS_DIR": "service records",
"SCANS_URL_PREFIX": "/scans/"
```

and run `build_my_car.py` again. `data\my_car_report.md` lists every line of
the record it could not tie to a part. Without `MY_CAR_DIR` none of this is
read and the app shows the model only.

## 5. Start another car

A car is a folder under `cars\` and one line in `config.json`
(`"CAR_DIR": "cars/your-car"`). To keep the 997 working alongside, make a
second config file with its own `CAR_DIR`, `DATA_DIR` and `STATE_DIR`, and set
the environment variable `EXPLORER_CONFIG` to it before the commands above.

- `car.json` (required): the app's name, and the make, model generation and engine.
- `physical_map.json` (required): the car's dimensions, its systems and
  assemblies, a stand-in shape with a position in millimetres for every part
  you want to see, and, if you have a manual, the rules that say which manual
  branch belongs to which system.
- `diagnose_map.json`, `shapes.json`, `body.json` (all optional): symptoms and
  weak points, shapes only this car has, and its drawn body. Without
  `body.json` the app draws a plain closed car from the dimensions.

**The parts map is hand-made, and it is by far the largest job.** Nothing
generates it. The 997's took many sessions of reading locations out of the
manual and placing some 170 shapes by measurement. Start with the dimensions
and one shape per system, build, look, and add from there; `build_hierarchy.py`
reports what is missing or misplaced, and the README covers the coordinates
and the shape types.

## Limits

- One manual layout (section 3). No PDFs.
- No CAD or 3D-scan conversion: parts are simple stand-in shapes placed by
  hand, plus one optional body model in glTF.
- The record reader expects one record layout (section 4).
- Windows is what this was built and tested on.
- It is a local app. The server listens on this PC only; do not put it on the
  public internet, and never publish a manual through it.
