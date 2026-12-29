# Atelier: export variables (a Figma plugin)

Figma only lets Enterprise seats read a file's variables through its REST API, so on other plans Atelier's Figma import
brings the layers but leaves the variables out. Plugins can read variables on every plan: this one saves them as a JSON
file in the same shape as the REST answer, and Atelier's import and "Update from Figma" accept that file.

## Install (once)
1. Open the **Figma desktop app** (development plugins can't be added in the browser).
2. Menu → Plugins → Development → **Import plugin from manifest…**, and pick `manifest.json` in this folder
   (Atelier also offers the folder as a download in its import dialog: unzip it first).

## Use
1. Open the Figma file, then Plugins → Development → **Atelier: export variables** → **Export** → **Download file**
   (or **Copy**, then paste in Atelier).
2. In Atelier: Import from Figma (or Update from Figma in an imported file) → **Variables file** → pick the file.

Leave "Also include library variables…" on when layers use variables from a team library: they aren't local to the
file, so the plugin finds them through the layers.

Run it again before each update if variables changed; an update without a variables file keeps the variables from the
last import as they are.
