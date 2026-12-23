# Using the explorer on the iPhone and iPad

This needs a service manual and your own records set up (docs/SETUP.md,
sections 3 and 4): job packs carry manual pages, and they are offered from the
"My car" tab.

The PC serves the app. The phone and tablet open it as a web app installed on
the home screen, and keep what they need for offline use in the garage. Nothing
is published: the app is only reachable from your own devices.

Why the setup: iOS only lets a web app work offline (service worker, storage)
over **HTTPS** with a certificate it trusts. The PC's local server is plain
HTTP on `127.0.0.1`, so something has to put HTTPS in front of it. The
recommended way is **Tailscale Serve**; the fallback is **mkcert** on the home
network.

## 1. Run the app on the PC

Start the server when you need it: to build or download a pack, or to let the
phone sync its notes and ticks back. From the project folder:

```powershell
node app\server\server.mjs
```

Leave that window open while you use it; Ctrl+C stops it. Check that
`http://127.0.0.1:8997/` opens on the PC. Once a pack is on the phone, the
server can be off in the garage.

After changing the app's code, rebuild it first. Use `npm.cmd`: many PCs block
plain `npm` in PowerShell.

```powershell
npm.cmd run build --prefix app
```

Optional: to have the server start whenever you log on instead, run
`scripts\install-autostart.ps1` (it adds a scheduled task for your user; the
same script with `-Remove` takes it away).

## 2. Tailscale (recommended)

Tailscale makes a private network of your own devices, and **Tailscale Serve**
gives the PC an HTTPS address with a real certificate that only your devices
can reach. It works from the garage Wi-Fi and from anywhere else. The free
personal plan is enough.

You do every sign-in yourself; nothing here creates an account.

1. **PC:** install Tailscale for Windows from https://tailscale.com/download,
   start it and sign in (Google, Microsoft, Apple or GitHub account).
2. **iPhone and iPad:** install Tailscale from the App Store, open it and sign in
   with the **same** account. Allow the VPN configuration when iOS asks.
3. **Admin console** (https://login.tailscale.com/admin/dns, in a browser on the PC):
   - check that **MagicDNS** is on (it is by default on new networks);
   - under **HTTPS Certificates**, click **Enable HTTPS**.
4. **PC, in PowerShell:** publish the app to your own devices only:

   ```powershell
   tailscale serve --bg 8997
   ```

   It prints an address like `https://your-pc.tail1234.ts.net/`. `--bg` keeps
   it running in the background and across restarts. Check it any time:

   ```powershell
   tailscale serve status
   ```

   To stop serving:

   ```powershell
   tailscale serve reset
   ```

   If your Tailscale version answers with a different syntax, `tailscale serve --help`
   shows the current form; the target is always the local port 8997.

   **Never run `tailscale funnel`.** Funnel puts the app on the public
   internet, and the manual must stay private. Serve only reaches devices
   signed in to your tailnet.

5. **iPhone / iPad:** with Tailscale connected, open the `https://…ts.net/`
   address in **Safari**. The first load can take a few seconds while the
   certificate is issued.
6. **Add to Home Screen:** Share button → **Add to Home Screen**. Always start
   the app from that icon. It runs full-screen, and iOS gives it its own
   storage, separate from Safari's.

## 3. Take a job to the garage

On the **desktop**:

1. **My car → Job packs for the garage** (or the "Take it to the garage" button
   under the service checklist).
2. Pick the job, for example the next service, choose whether to
   include every page of the parts involved and the invoice scans, and click
   **Build pack on the PC**. The size is shown before you build.

On the **iPhone / iPad**, at home, with Tailscale on:

3. Open the app from the home screen → **My car → Job packs**. The pack you
   built shows with its size. Tap **Download to this device**.
4. When it shows **on this device**, the checklist lines show **on this
   device** next to each manual page.

In the garage, with or without Wi-Fi:

- The checklist, torques, fluids, specs, part cards, the 3D model, notes and
  the service log all work offline. Manual pages and diagrams work if they are
  in a downloaded pack; other pages show "Not downloaded to this device".
- Ticks, log entries and notes made on the phone are kept on the phone and sent
  to the PC as soon as it is reachable again (Tailscale on, PC switched on).
  The desktop picks them up when its window is focused. If both changed the
  same note, the later edit wins.
- An **Offline** button in the top bar shows when the PC cannot be reached.

Packs stay on the device until you remove them. When the pack is rebuilt on the
PC, the device shows **Update on this device**.

**Test before you rely on it:** after downloading a pack, switch the
phone to **airplane mode**, open the app from the home screen and open each
checklist line and its manual pages.

## 4. Fallback: mkcert on the home network

Use this only if you do not want Tailscale. It works on the home Wi-Fi only,
and each device must trust a certificate authority that you create.

1. **PC:** install mkcert:

   ```powershell
   winget install FiloSottile.mkcert
   ```

   Then create your own local certificate authority:

   ```powershell
   mkcert -install
   ```

2. **PC:** find the PC's name and home-network address (`ipconfig`, the IPv4
   address of the Wi-Fi or Ethernet adapter, e.g. `192.168.1.20`), then make a
   certificate for them. Run this from the project folder:

   ```powershell
   mkdir state\certs; mkcert -cert-file state\certs\lan.pem -key-file state\certs\lan-key.pem 192.168.1.20 your-pc-name localhost
   ```

3. **PC:** add to `config.json`:

   ```json
   "LAN_HTTPS": { "cert": "state/certs/lan.pem", "key": "state/certs/lan-key.pem", "port": 8998 }
   ```

   Then restart the server. It now also listens on port 8998 on the network.
   Windows Firewall asks whether to allow Node.js: allow it on **private
   networks only**.

4. **iPhone / iPad:** trust the authority.
   - Find the file on the PC:

     ```powershell
     mkcert -CAROOT
     ```

     The file is `rootCA.pem` in that folder. Send it to the phone with AirDrop
     or email and open it. iOS says "Profile Downloaded".
   - **Settings → General → VPN & Device Management** → the profile → **Install**.
   - **Settings → General → About → Certificate Trust Settings** → turn on full
     trust for the mkcert certificate.
5. Open `https://192.168.1.20:8998/` in Safari, then Add to Home Screen as above.

Keep `rootCA-key.pem` (in the CAROOT folder) private: anyone with it can make
certificates your devices would trust. To undo everything, run
`mkcert -uninstall`, delete the profile on each device and remove `LAN_HTTPS`
from `config.json`.

## What is where

| Where | What |
|---|---|
| PC `state\garage.json` | Notes, service log, checklist ticks, diagnose answers (merged from every device) |
| PC `state\packs\*.json` | Pack definitions: which files each pack holds and their sizes |
| Device, app storage | Its own copy of the notes and log, the app itself, the data files, downloaded packs |
| PC `manual\`, `service records\` | Read only; never copied except into packs a device downloads |
