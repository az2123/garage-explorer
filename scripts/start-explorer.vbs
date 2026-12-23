' Starts the 997 Garage Explorer server without a console window.
' Used by the scheduled task that install-autostart.ps1 creates; output goes to
' state\server.log. The server listens on 127.0.0.1:8997 only (Tailscale Serve
' or the optional mkcert listener make it reachable from the phone).
Dim shell, fso, root
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = root
If Not fso.FolderExists(root & "\state") Then fso.CreateFolder(root & "\state")
shell.Run "cmd /c node app\server\server.mjs >> state\server.log 2>&1", 0, False
