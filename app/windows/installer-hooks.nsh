; Tauri's installerHooks file (bundle.windows.nsis.installerHooks in tauri.windows.conf.json).
; Tauri includes it once, near the top of its installer.nsi; it pulls in the two parts:
;   nebula.nsh               the installer's look (start page, dark install and finish pages)
;   project-association.nsh  project file associations and the WAVE -> Infinite Audios move
!include "${__FILEDIR__}\nebula.nsh"
!include "${__FILEDIR__}\project-association.nsh"
