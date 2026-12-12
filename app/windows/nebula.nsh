; Nebula look for the Windows installer: a dark start page in the style of the app's start-up
; screen (logo, INSTALL button, install folder), and the dark palette on the install and finish
; pages. Included from installer-hooks.nsh, which Tauri includes near the top of its own
; installer.nsi, before its pages, so the page declared here comes first.
;
; Tauri's defines (PRODUCTNAME, VERSION, ...) and its variables (PassiveMode, ...) are declared
; after this file is included, so nothing here may use them: the product name comes from
; $(^Name) and the passive flag is read from the command line.

!include LogicLib.nsh
!include nsDialogs.nsh
!include WinMessages.nsh

; Pages from this one to Tauri's install page: Welcome, reinstall, folder, start menu, install.
; The start page replaces the first four (the folder choice is on it, and an existing install is
; updated in place, as the in-app updater does). Add 1 if the config ever gets a licenseFile,
; and 1 more for installMode "both", as each adds a page before the folder page.
!define NEBULA_PAGES_TO_INSTALL 5

; Palette, from the start-up screen (ui index.html, #msk-splash)
!define NEBULA_BG 0x050608
!define NEBULA_TEXT 0xEFE9DE
!define NEBULA_MUTED 0xB9B4AB
!define NEBULA_DIM 0x6E6A64
!define NEBULA_TEAL 0x22D3B6
; progress bar colours are COLORREF (0x00BBGGRR): #8f6bff and #161a22
!define NEBULA_BAR 0x00FF6B8F
!define NEBULA_BAR_BG 0x00221A16

; Modern UI colours for its own full-window pages (finish) and the header strip
!ifndef MUI_BGCOLOR
  !define MUI_BGCOLOR 050608
!endif
!ifndef MUI_TEXTCOLOR
  !define MUI_TEXTCOLOR EFE9DE
!endif
!ifndef MUI_INSTFILESPAGE_COLORS
  !define MUI_INSTFILESPAGE_COLORS "EFE9DE 0B0D12"
!endif
!ifndef MUI_CUSTOMFUNCTION_GUIINIT
  !define MUI_CUSTOMFUNCTION_GUIINIT NebulaGuiInit
!endif

!define NEBULA_SS_CENTER 0x1
!define NEBULA_SS_NOTIFY 0x100
!define NEBULA_SS_CENTERIMAGE 0x200
!define NEBULA_SS_PATHELLIPSIS 0x8000
!define NEBULA_PBM_SETBARCOLOR 0x0409
!define NEBULA_PBM_SETBKCOLOR 0x2001
!define NEBULA_WM_NOTIFY_OUTER_NEXT 0x408

Var NebulaDialog
Var NebulaScale
Var NebulaLogo
Var NebulaLogoImage
Var NebulaButton
Var NebulaButtonImage
Var NebulaPath
Var NebulaChange
Var NebulaCredit
Var NebulaMonoFont
Var NebulaLinkFont
Var NebulaSmallFont
Var NebulaBigFont
Var NebulaStatusFont

Page custom NebulaPageShow NebulaPageLeave

; The outer window: dark behind the pages and the button row
Function NebulaGuiInit
  SetCtlColors $HWNDPARENT ${NEBULA_TEXT} ${NEBULA_BG}
  GetDlgItem $0 $HWNDPARENT 1028
  SetCtlColors $0 /BRANDING ${NEBULA_DIM} ${NEBULA_BG}
  ShowWindow $0 ${SW_HIDE} ; no "Nullsoft Install System" line over the bottom edge
FunctionEnd

; Shows (SW_SHOW) or hides (SW_HIDE) the header strip, as Modern UI does for its welcome page
Function NebulaSetHeader
  Exch $0
  Push $1
  Push $2
  LockWindow on
  ${If} $0 = ${SW_HIDE}
    StrCpy $2 ${SW_SHOW}
  ${Else}
    StrCpy $2 ${SW_HIDE}
  ${EndIf}
  ; header background, title, subtitle, header image, line under the header
  GetDlgItem $1 $HWNDPARENT 1034
  ShowWindow $1 $0
  GetDlgItem $1 $HWNDPARENT 1037
  ShowWindow $1 $0
  GetDlgItem $1 $HWNDPARENT 1038
  ShowWindow $1 $0
  GetDlgItem $1 $HWNDPARENT 1046
  ShowWindow $1 $0
  GetDlgItem $1 $HWNDPARENT 1035
  ShowWindow $1 $0
  ; full-width line above the buttons, shown instead of the header line
  GetDlgItem $1 $HWNDPARENT 1045
  ShowWindow $1 $2
  LockWindow off
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function NebulaPageShow
  ; Passive installs (the in-app updater) and silent ones skip it, as they skip Tauri's pages
  ClearErrors
  ${GetOptions} $CMDLINE "/P" $0
  ${IfNot} ${Errors}
    Abort
  ${EndIf}
  ${If} ${Silent}
    Abort
  ${EndIf}

  ; Images at the screen's scale, so they stay sharp: 100%, 150% or 200%
  StrCpy $NebulaScale 100
  StrCpy $0 96 ; kept if GetDpiForWindow is missing (before Windows 10 1607)
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
  ${If} $0 > 156
    StrCpy $NebulaScale 200
  ${ElseIf} $0 > 108
    StrCpy $NebulaScale 150
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\nebula-logo-100.bmp" "${__FILEDIR__}\nebula\logo-100.bmp"
  File "/oname=$PLUGINSDIR\nebula-logo-150.bmp" "${__FILEDIR__}\nebula\logo-150.bmp"
  File "/oname=$PLUGINSDIR\nebula-logo-200.bmp" "${__FILEDIR__}\nebula\logo-200.bmp"
  File "/oname=$PLUGINSDIR\nebula-button-100.bmp" "${__FILEDIR__}\nebula\button-100.bmp"
  File "/oname=$PLUGINSDIR\nebula-button-150.bmp" "${__FILEDIR__}\nebula\button-150.bmp"
  File "/oname=$PLUGINSDIR\nebula-button-200.bmp" "${__FILEDIR__}\nebula\button-200.bmp"

  Push ${SW_HIDE}
  Call NebulaSetHeader

  nsDialogs::Create 1044
  Pop $NebulaDialog
  ${If} $NebulaDialog == error
    Push ${SW_SHOW}
    Call NebulaSetHeader
    Abort
  ${EndIf}
  SetCtlColors $NebulaDialog ${NEBULA_TEXT} ${NEBULA_BG}

  ; Logo and name. The image is centred in a full-width control, which fills the rest with the
  ; image's corner colour: the page colour.
  ${NSD_CreateBitmap} 0 2u 100% 94u ""
  Pop $NebulaLogo
  ${NSD_AddStyle} $NebulaLogo ${NEBULA_SS_CENTERIMAGE}
  SetCtlColors $NebulaLogo ${NEBULA_TEXT} ${NEBULA_BG} ; the sides of the control: page colour, not white
  ${NSD_SetImage} $NebulaLogo "$PLUGINSDIR\nebula-logo-$NebulaScale.bmp" $NebulaLogoImage

  ; INSTALL: clicking it is the same as the Install (Next) button below
  ${NSD_CreateBitmap} 0 96u 100% 48u ""
  Pop $NebulaButton
  ${NSD_AddStyle} $NebulaButton 0x300 ; centre image, notify on click
  SetCtlColors $NebulaButton ${NEBULA_TEXT} ${NEBULA_BG}
  ${NSD_SetImage} $NebulaButton "$PLUGINSDIR\nebula-button-$NebulaScale.bmp" $NebulaButtonImage
  ${NSD_OnClick} $NebulaButton NebulaInstallClick

  ; Install folder, and a link to change it
  ${NSD_CreateLabel} 8u 146u -16u 10u "$INSTDIR"
  Pop $NebulaPath
  ${NSD_AddStyle} $NebulaPath 0x8001 ; centred, "..." in the middle of a long path
  SetCtlColors $NebulaPath ${NEBULA_MUTED} ${NEBULA_BG}
  CreateFont $NebulaMonoFont "Consolas" 9 400
  SendMessage $NebulaPath ${WM_SETFONT} $NebulaMonoFont 1

  ${NSD_CreateLabel} 0 157u 100% 11u "Change install folder"
  Pop $NebulaChange
  ${NSD_AddStyle} $NebulaChange 0x101 ; centred, notify on click
  SetCtlColors $NebulaChange ${NEBULA_TEAL} ${NEBULA_BG}
  CreateFont $NebulaLinkFont "Segoe UI" 9 600
  SendMessage $NebulaChange ${WM_SETFONT} $NebulaLinkFont 1
  ${NSD_OnClick} $NebulaChange NebulaChangeClick

  ${NSD_CreateLabel} 0 -12u 100% 9u "B Y   M S K"
  Pop $NebulaCredit
  ${NSD_AddStyle} $NebulaCredit ${NEBULA_SS_CENTER}
  SetCtlColors $NebulaCredit ${NEBULA_DIM} ${NEBULA_BG}
  CreateFont $NebulaSmallFont "Segoe UI" 7 400
  SendMessage $NebulaCredit ${WM_SETFONT} $NebulaSmallFont 1

  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Install"
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}

  nsDialogs::Show

  ${NSD_FreeImage} $NebulaLogoImage
  ${NSD_FreeImage} $NebulaButtonImage
FunctionEnd

Function NebulaInstallClick
  Pop $0 ; the clicked control
  ; posted, not sent, so the page is not torn down from inside its own click handler
  System::Call 'user32::PostMessage(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function NebulaChangeClick
  Pop $0 ; the clicked control
  nsDialogs::SelectFolderDialog "Choose where to install $(^Name)" "$INSTDIR"
  Pop $0
  ${If} $0 == error
  ${OrIf} $0 == ""
    Return
  ${EndIf}
  ; a drive root comes back as "D:\"
  StrCpy $1 $0 1 -1
  ${If} $1 == "\"
    StrCpy $0 $0 -1
  ${EndIf}
  ; keep the app in a folder of its own, as Tauri's folder page does
  StrLen $1 "$(^Name)"
  StrCpy $2 $0 "" -$1
  ${If} $2 != "$(^Name)"
    StrCpy $0 "$0\$(^Name)"
  ${EndIf}
  StrCpy $INSTDIR $0
  ${NSD_SetText} $NebulaPath $INSTDIR
FunctionEnd

Function NebulaPageLeave
  Push ${SW_SHOW}
  Call NebulaSetHeader
  ; the small buttons are back for the next pages (Finish)
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_SHOW}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_SHOW}
  ; Straight to the install page (see NEBULA_PAGES_TO_INSTALL)
  SendMessage $HWNDPARENT ${NEBULA_WM_NOTIFY_OUTER_NEXT} ${NEBULA_PAGES_TO_INSTALL} 0
  Abort
FunctionEnd

; The install page: dark page and status text, purple progress bar. Inserted at the start of
; NSIS_HOOK_PREINSTALL, which runs while that page is showing (also for the in-app updater).
!macro NEBULA_STYLE_INSTALL_PAGE
  ${IfNot} ${Silent}
    Call NebulaStyleInstallPage
  ${EndIf}
!macroend

Function NebulaStyleInstallPage
  Push $0
  Push $1
  FindWindow $0 "#32770" "" $HWNDPARENT
  ${If} $0 <> 0
    SetCtlColors $0 ${NEBULA_TEXT} ${NEBULA_BG}
    GetDlgItem $1 $0 1006
    SetCtlColors $1 ${NEBULA_TEXT} ${NEBULA_BG}
    GetDlgItem $1 $0 1004
    ; a themed progress bar ignores colours: drop its theme first
    System::Call 'uxtheme::SetWindowTheme(p r1, w " ", w " ")'
    SendMessage $1 ${NEBULA_PBM_SETBARCOLOR} 0 ${NEBULA_BAR}
    SendMessage $1 ${NEBULA_PBM_SETBKCOLOR} 0 ${NEBULA_BAR_BG}
    ; template 21 (installing): no "Show details" button or file list, no grey lines, a larger
    ; status line in the app's colours
    GetDlgItem $1 $0 1027
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $0 1016
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $0 1006
    ${If} $NebulaStatusFont == ""
      CreateFont $NebulaStatusFont "Segoe UI" 10 600
    ${EndIf}
    SendMessage $1 ${WM_SETFONT} $NebulaStatusFont 1
    SetCtlColors $1 ${NEBULA_TEAL} ${NEBULA_BG}
    GetDlgItem $1 $HWNDPARENT 1035
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $HWNDPARENT 1045
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $HWNDPARENT 1036
    ShowWindow $1 ${SW_HIDE}
    System::Call 'user32::InvalidateRect(p r0, p 0, i 1)'
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

; The finish page is dark (MUI_BGCOLOR), but themed checkboxes draw black text whatever their
; colours, so its two checkboxes (create a desktop shortcut, run the app) lose their theme.
; NSIS_HOOK_PREFINISHPAGE is Tauri's hook right before the finish page (Tauri bundler 2.11+).
Function NebulaFinishShow
  Push $0
  Push $1
  FindWindow $0 "#32770" "" $HWNDPARENT
  StrCpy $1 0
  ${Do}
    FindWindow $1 "Button" "" $0 $1
    ${If} $1 = 0
      ${Break}
    ${EndIf}
    System::Call 'uxtheme::SetWindowTheme(p r1, w " ", w " ")'
    SetCtlColors $1 ${NEBULA_TEXT} ${NEBULA_BG}
  ${Loop}
  ; template 21 (finish): a big "You're all set" and one plain line under it
  GetDlgItem $1 $0 1201
  ${If} $1 <> 0
    ${If} $NebulaBigFont == ""
      CreateFont $NebulaBigFont "Segoe UI" 16 700
    ${EndIf}
    SendMessage $1 ${WM_SETFONT} $NebulaBigFont 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:You're all set"
    SetCtlColors $1 ${NEBULA_TEXT} ${NEBULA_BG}
  ${EndIf}
  GetDlgItem $1 $0 1202
  ${If} $1 <> 0
    SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^Name) is installed. Leave the box ticked to open it now. It updates itself from here on."
    SetCtlColors $1 ${NEBULA_MUTED} ${NEBULA_BG}
  ${EndIf}
  GetDlgItem $1 $HWNDPARENT 1045
  ShowWindow $1 ${SW_HIDE}
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW NebulaFinishShow
!macroend
