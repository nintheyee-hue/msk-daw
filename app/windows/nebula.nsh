; The Windows installer's look, built to the approved template: one dark window with a left panel
; (gold infinity sign, the name and the version), a step row (1 Install, 2 Copying, 3 Done) and the
; page on the right. The start page has the install folder, Browse, a desktop shortcut toggle and a
; gold Install button. The install page has a gold progress line, and the finish page has Launch
; and Close. Included from installer-hooks.nsh, which Tauri includes near the top of its own
; installer.nsi, before its pages, so the page declared here comes first.
;
; Tauri's defines (PRODUCTNAME, VERSION, ...) and its variables (PassiveMode, ...) are declared
; after this file is included, so nothing here may use them: the product name comes from
; $(^Name), the version from the installer's own version info, and the passive flag from the
; command line.
;
; The panel, the step row and the page title belong to the outer window, so they stay put while
; the pages change. They are made in .onGUIInit, on the window's own thread (the install page is
; styled from the install thread, which has no message loop to paint new windows).

!include LogicLib.nsh
!include nsDialogs.nsh
!include WinMessages.nsh

; Pages from this one to Tauri's install page: Welcome, reinstall, folder, start menu, install.
; The start page replaces the first four (the folder choice is on it, and an existing install is
; updated in place, as the in-app updater does). Add 1 if the config ever gets a licenseFile,
; and 1 more for installMode "both", as each adds a page before the folder page.
!define NEBULA_PAGES_TO_INSTALL 5

; Palette: the app's Infinite Canvas look. SetCtlColors takes 0xRRGGBB.
!define NEBULA_BG 0x0F1013
!define NEBULA_PANEL 0x0C0D10
!define NEBULA_BORDER 0x1D1E22
!define NEBULA_FIELD 0x17181C
!define NEBULA_TEXT 0xF1EFEB
!define NEBULA_MUTED 0x8B8E95
!define NEBULA_DIM 0x6C6F76
!define NEBULA_GOLD 0xE9B872
!define NEBULA_ON_GOLD 0x1A1510
; progress bar colours are COLORREF (0x00BBGGRR): gold #e9b872 on #17181c
!define NEBULA_BAR 0x0072B8E9
!define NEBULA_BAR_BG 0x001C1817

; Modern UI colours for its own full-window page (finish)
!ifndef MUI_BGCOLOR
  !define MUI_BGCOLOR 0F1013
!endif
!ifndef MUI_TEXTCOLOR
  !define MUI_TEXTCOLOR F1EFEB
!endif
!ifndef MUI_INSTFILESPAGE_COLORS
  !define MUI_INSTFILESPAGE_COLORS "F1EFEB 0F1013"
!endif
!ifndef MUI_CUSTOMFUNCTION_GUIINIT
  !define MUI_CUSTOMFUNCTION_GUIINIT NebulaGuiInit
!endif

; static control styles: child + visible, centred text, vertically centred, clickable, "..." in a path
!define NEBULA_WS_CHILD_VISIBLE 0x50000000
!define NEBULA_SS_CENTER 0x1
!define NEBULA_SS_NOTIFY 0x100
!define NEBULA_SS_CENTERIMAGE 0x200
!define NEBULA_SS_PATHELLIPSIS 0x8000
!define NEBULA_PBM_SETBARCOLOR 0x0409
!define NEBULA_PBM_SETBKCOLOR 0x2001
!define NEBULA_WM_NOTIFY_OUTER_NEXT 0x408

; Layout, in pixels at 100 % (scaled by NebulaPx): panel width, the right side's left edge and
; margin, the step row and the title, and where the page starts with and without a title.
!define NEBULA_PANEL_W 150
!define NEBULA_RIGHT_X 173
!define NEBULA_RIGHT_PAD 22
!define NEBULA_STEPS_Y 18
!define NEBULA_TITLE_Y 44
!define NEBULA_PAGE_Y 46
!define NEBULA_PAGE_Y_TITLED 86
!define NEBULA_BOTTOM_PAD 18

Var NebulaDpi
Var NebulaW
Var NebulaH
Var NebulaStep1
Var NebulaStep2
Var NebulaStep3
Var NebulaTitle
Var NebulaShortcut
Var NebulaPath
Var NebulaCheck
Var NebulaRun
Var NebulaPage
Var NebulaFontSmall
Var NebulaFontBody
Var NebulaFontButton
Var NebulaFontTitle
Var NebulaFontCheck

Page custom NebulaPageShow NebulaPageLeave

; Pixels at 100 % to pixels at the window's scale. Push the value, call, pop the result.
Function NebulaPx
  Exch $0
  IntOp $0 $0 * $NebulaDpi
  IntOp $0 $0 / 96
  Exch $0
FunctionEnd

!macro NEBULA_PX OUT VALUE
  Push ${VALUE}
  Call NebulaPx
  Pop ${OUT}
!macroend

; A text control on the outer window: OUT = handle. X Y W H are already scaled.
!macro NEBULA_OUTER_TEXT OUT TEXT STYLE X Y W H FG BG FONT
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "${TEXT}", i ${STYLE}, i ${X}, i ${Y}, i ${W}, i ${H}, p $HWNDPARENT, p 0, p 0, p 0) p .s'
  Pop ${OUT}
  SetCtlColors ${OUT} ${FG} ${BG}
  SendMessage ${OUT} ${WM_SETFONT} ${FONT} 1
!macroend

; Rounded corners on a control: push the control, then the corner size at 100 %.
Function NebulaRound
  Exch $1 ; corner
  Exch
  Exch $0 ; control
  Push $2
  Push $3
  Push $4
  !insertmacro NEBULA_PX $1 $1
  System::Call '*(i 0, i 0, i 0, i 0) p .r2'
  System::Call 'user32::GetClientRect(p r0, p r2)'
  System::Call '*$2(i, i, i .r3, i .r4)'
  System::Free $2
  IntOp $3 $3 + 1
  IntOp $4 $4 + 1
  System::Call 'gdi32::CreateRoundRectRgn(i 0, i 0, i r3, i r4, i r1, i r1) p .r2'
  System::Call 'user32::SetWindowRgn(p r0, p r2, i 1)'
  Pop $4
  Pop $3
  Pop $2
  Pop $0
  Pop $1
FunctionEnd

!macro NEBULA_ROUND CONTROL CORNER
  Push ${CONTROL}
  Push ${CORNER}
  Call NebulaRound
!macroend

; Lights step 1, 2 or 3 in gold, the others muted
Function NebulaSetStep
  Exch $0
  SetCtlColors $NebulaStep1 ${NEBULA_DIM} ${NEBULA_BG}
  SetCtlColors $NebulaStep2 ${NEBULA_DIM} ${NEBULA_BG}
  SetCtlColors $NebulaStep3 ${NEBULA_DIM} ${NEBULA_BG}
  ${If} $0 = 1
    SetCtlColors $NebulaStep1 ${NEBULA_GOLD} ${NEBULA_BG}
  ${ElseIf} $0 = 2
    SetCtlColors $NebulaStep2 ${NEBULA_GOLD} ${NEBULA_BG}
  ${Else}
    SetCtlColors $NebulaStep3 ${NEBULA_GOLD} ${NEBULA_BG}
  ${EndIf}
  System::Call 'user32::InvalidateRect(p $NebulaStep1, p 0, i 1)'
  System::Call 'user32::InvalidateRect(p $NebulaStep2, p 0, i 1)'
  System::Call 'user32::InvalidateRect(p $NebulaStep3, p 0, i 1)'
  Pop $0
FunctionEnd

; The page title over the right side: push the text ("" hides it)
Function NebulaSetTitle
  Exch $0
  ${If} $0 == ""
    ShowWindow $NebulaTitle ${SW_HIDE}
  ${Else}
    SendMessage $NebulaTitle ${WM_SETTEXT} 0 "STR:$0"
    ShowWindow $NebulaTitle ${SW_SHOW}
  ${EndIf}
  Pop $0
FunctionEnd

; Hides the classic parts of the outer window: header strip, lines, branding and the button row
; (each page draws its own buttons). Enter and Esc still reach the window.
Function NebulaHideChrome
  Push $0
  Push $1
  ${ForEach} $1 1 3 + 1
    GetDlgItem $0 $HWNDPARENT $1
    ShowWindow $0 ${SW_HIDE}
  ${Next}
  ${ForEach} $1 1034 1038 + 1
    GetDlgItem $0 $HWNDPARENT $1
    ShowWindow $0 ${SW_HIDE}
  ${Next}
  GetDlgItem $0 $HWNDPARENT 1028
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1045
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1046
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1256
  ShowWindow $0 ${SW_HIDE}
  Pop $1
  Pop $0
FunctionEnd

; Puts the page (NebulaPage) on the right side, from TOP (at 100 %) to the bottom margin
Function NebulaPlacePage
  Exch $0 ; top
  Push $1
  Push $2
  Push $3
  Push $4
  !insertmacro NEBULA_PX $0 $0
  !insertmacro NEBULA_PX $2 ${NEBULA_RIGHT_X}
  !insertmacro NEBULA_PX $3 ${NEBULA_RIGHT_PAD}
  IntOp $3 $NebulaW - $3
  IntOp $3 $3 - $2
  !insertmacro NEBULA_PX $4 ${NEBULA_BOTTOM_PAD}
  IntOp $4 $NebulaH - $4
  IntOp $4 $4 - $0
  System::Call 'user32::SetWindowPos(p $NebulaPage, p 0, i r2, i r0, i r3, i r4, i 0x14)'
  SetCtlColors $NebulaPage ${NEBULA_TEXT} ${NEBULA_BG}
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; The outer window: dark, with the panel, the step row and the (hidden) title
Function NebulaGuiInit
  StrCpy $NebulaShortcut 1
  StrCpy $NebulaDpi 96 ; kept if GetDpiForWindow is missing (before Windows 10 1607)
  StrCpy $0 0
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
  ${If} $0 > 0
    StrCpy $NebulaDpi $0
  ${EndIf}
  System::Call '*(i 0, i 0, i 0, i 0) p .r1'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r1)'
  System::Call '*$1(i, i, i .r2, i .r3)'
  StrCpy $NebulaW $2
  StrCpy $NebulaH $3
  System::Free $1

  SetCtlColors $HWNDPARENT ${NEBULA_TEXT} ${NEBULA_BG}
  Call NebulaHideChrome
  ; a dark title bar (Windows 10 20H1+ and 11; ignored where unsupported)
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  ${If} ${Silent}
    Return
  ${EndIf}

  CreateFont $NebulaFontSmall "Segoe UI" 8 600
  CreateFont $NebulaFontBody "Segoe UI" 9 400
  CreateFont $NebulaFontButton "Segoe UI" 10 600
  CreateFont $NebulaFontTitle "Segoe UI" 15 600
  CreateFont $NebulaFontCheck "Segoe UI Symbol" 8 700
  CreateFont $2 "Segoe UI" 30 300 ; the infinity sign
  CreateFont $3 "Segoe UI" 10 600 ; the name

  ; Left panel, stacked from top to bottom so no two controls overlap: filler, sign, name,
  ; version, filler. The version comes from the installer's own version info.
  !insertmacro NEBULA_PX $R0 ${NEBULA_PANEL_W}
  !insertmacro NEBULA_PX $R1 120
  IntOp $R1 $NebulaH - $R1
  IntOp $R1 $R1 / 2 ; top of the sign
  !insertmacro NEBULA_PX $R2 60 ; sign height
  !insertmacro NEBULA_PX $R3 22 ; name height
  !insertmacro NEBULA_PX $R4 18 ; version height
  !insertmacro NEBULA_OUTER_TEXT $0 "" ${NEBULA_WS_CHILD_VISIBLE} 0 0 $R0 $R1 ${NEBULA_PANEL} ${NEBULA_PANEL} $NebulaFontBody
  !insertmacro NEBULA_OUTER_TEXT $0 "∞" 0x50000201 0 $R1 $R0 $R2 ${NEBULA_GOLD} ${NEBULA_PANEL} $2
  IntOp $R1 $R1 + $R2
  !insertmacro NEBULA_OUTER_TEXT $0 "$(^Name)" 0x50000201 0 $R1 $R0 $R3 ${NEBULA_TEXT} ${NEBULA_PANEL} $3
  IntOp $R1 $R1 + $R3
  StrCpy $4 ""
  ClearErrors
  GetDLLVersion "$EXEPATH" $5 $6
  ${IfNot} ${Errors}
    IntOp $7 $5 >> 16
    IntOp $5 $5 & 0xFFFF
    IntOp $6 $6 >> 16
    StrCpy $4 "Version $7.$5.$6"
  ${EndIf}
  !insertmacro NEBULA_OUTER_TEXT $0 "$4" 0x50000001 0 $R1 $R0 $R4 ${NEBULA_DIM} ${NEBULA_PANEL} $NebulaFontBody
  IntOp $R1 $R1 + $R4
  IntOp $R2 $NebulaH - $R1
  !insertmacro NEBULA_OUTER_TEXT $0 "" ${NEBULA_WS_CHILD_VISIBLE} 0 $R1 $R0 $R2 ${NEBULA_PANEL} ${NEBULA_PANEL} $NebulaFontBody
  ; its right edge
  !insertmacro NEBULA_PX $R2 1
  !insertmacro NEBULA_OUTER_TEXT $0 "" ${NEBULA_WS_CHILD_VISIBLE} $R0 0 $R2 $NebulaH ${NEBULA_BORDER} ${NEBULA_BORDER} $NebulaFontBody

  ; Step row
  !insertmacro NEBULA_PX $R0 ${NEBULA_RIGHT_X}
  !insertmacro NEBULA_PX $R1 ${NEBULA_STEPS_Y}
  !insertmacro NEBULA_PX $R2 92
  !insertmacro NEBULA_PX $R3 16
  !insertmacro NEBULA_OUTER_TEXT $NebulaStep1 "1  ·  INSTALL" ${NEBULA_WS_CHILD_VISIBLE} $R0 $R1 $R2 $R3 ${NEBULA_GOLD} ${NEBULA_BG} $NebulaFontSmall
  IntOp $R0 $R0 + $R2
  !insertmacro NEBULA_OUTER_TEXT $NebulaStep2 "2  ·  COPYING" ${NEBULA_WS_CHILD_VISIBLE} $R0 $R1 $R2 $R3 ${NEBULA_DIM} ${NEBULA_BG} $NebulaFontSmall
  IntOp $R0 $R0 + $R2
  !insertmacro NEBULA_OUTER_TEXT $NebulaStep3 "3  ·  DONE" ${NEBULA_WS_CHILD_VISIBLE} $R0 $R1 $R2 $R3 ${NEBULA_DIM} ${NEBULA_BG} $NebulaFontSmall

  ; Page title (install and finish pages)
  !insertmacro NEBULA_PX $R0 ${NEBULA_RIGHT_X}
  !insertmacro NEBULA_PX $R1 ${NEBULA_TITLE_Y}
  !insertmacro NEBULA_PX $R2 ${NEBULA_RIGHT_PAD}
  IntOp $R2 $NebulaW - $R2
  IntOp $R2 $R2 - $R0
  !insertmacro NEBULA_PX $R3 36
  !insertmacro NEBULA_OUTER_TEXT $NebulaTitle "" 0x40000200 $R0 $R1 $R2 $R3 ${NEBULA_TEXT} ${NEBULA_BG} $NebulaFontTitle
FunctionEnd

; Width and height of the page (NebulaPage), into $R8 and $R9
Function NebulaPageSize
  Push $1
  System::Call '*(i 0, i 0, i 0, i 0) p .r1'
  System::Call 'user32::GetClientRect(p $NebulaPage, p r1)'
  System::Call '*$1(i, i, i .R8, i .R9)'
  System::Free $1
  Pop $1
FunctionEnd

; A gold button (Install, Launch) at the page's bottom right, OFFSET from the right edge (scaled):
; OUT = handle
!macro NEBULA_GOLD_BUTTON OUT TEXT WIDTH OFFSET
  !insertmacro NEBULA_PX $R4 ${WIDTH}
  !insertmacro NEBULA_PX $R5 38
  IntOp $R6 $R8 - $R4
  IntOp $R6 $R6 - ${OFFSET}
  IntOp $R7 $R9 - $R5
  ${NSD_CreateLabel} $R6 $R7 $R4 $R5 "${TEXT}"
  Pop ${OUT}
  ${NSD_AddStyle} ${OUT} 0x301
  SetCtlColors ${OUT} ${NEBULA_ON_GOLD} ${NEBULA_GOLD}
  SendMessage ${OUT} ${WM_SETFONT} $NebulaFontButton 1
  !insertmacro NEBULA_ROUND ${OUT} 8
!macroend

; A dark field-style button: OUT = handle
!macro NEBULA_FIELD_BUTTON OUT TEXT X Y W H
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} "${TEXT}"
  Pop ${OUT}
  ${NSD_AddStyle} ${OUT} 0x301
  SetCtlColors ${OUT} ${NEBULA_TEXT} ${NEBULA_FIELD}
  SendMessage ${OUT} ${WM_SETFONT} $NebulaFontBody 1
  !insertmacro NEBULA_ROUND ${OUT} 8
!macroend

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

  nsDialogs::Create 1044
  Pop $NebulaPage
  ${If} $NebulaPage == error
    Abort
  ${EndIf}
  Call NebulaHideChrome
  Push ${NEBULA_PAGE_Y}
  Call NebulaPlacePage
  Push 1
  Call NebulaSetStep
  Push ""
  Call NebulaSetTitle
  Call NebulaPageSize

  ; INSTALL TO
  !insertmacro NEBULA_PX $R5 16
  ${NSD_CreateLabel} 0 0 $R8 $R5 "INSTALL TO"
  Pop $0
  SetCtlColors $0 ${NEBULA_MUTED} ${NEBULA_BG}
  SendMessage $0 ${WM_SETFONT} $NebulaFontSmall 1

  ; the folder, and Browse beside it
  !insertmacro NEBULA_PX $R1 22 ; top
  !insertmacro NEBULA_PX $R2 32 ; height
  !insertmacro NEBULA_PX $R3 84 ; Browse width
  !insertmacro NEBULA_PX $R4 8 ; gap
  IntOp $R6 $R8 - $R3
  IntOp $R6 $R6 - $R4 ; field width
  ${NSD_CreateLabel} 0 $R1 $R6 $R2 "   $INSTDIR"
  Pop $NebulaPath
  ${NSD_AddStyle} $NebulaPath 0x8200 ; vertically centred, "..." in the middle of a long path
  SetCtlColors $NebulaPath ${NEBULA_MUTED} ${NEBULA_FIELD}
  SendMessage $NebulaPath ${WM_SETFONT} $NebulaFontBody 1
  !insertmacro NEBULA_ROUND $NebulaPath 8
  IntOp $R7 $R8 - $R3
  !insertmacro NEBULA_FIELD_BUTTON $0 "Browse" $R7 $R1 $R3 $R2
  ${NSD_OnClick} $0 NebulaBrowseClick

  ; Desktop shortcut: a gold square with a tick, and its name; both toggle it
  !insertmacro NEBULA_PX $R1 70
  !insertmacro NEBULA_PX $R2 16
  ${NSD_CreateLabel} 0 $R1 $R2 $R2 "✓"
  Pop $NebulaCheck
  ${NSD_AddStyle} $NebulaCheck 0x301
  SendMessage $NebulaCheck ${WM_SETFONT} $NebulaFontCheck 1
  !insertmacro NEBULA_ROUND $NebulaCheck 4
  ${NSD_OnClick} $NebulaCheck NebulaShortcutClick
  Call NebulaShowShortcut
  !insertmacro NEBULA_PX $R3 26
  !insertmacro NEBULA_PX $R4 4
  IntOp $R1 $R1 - $R4
  !insertmacro NEBULA_PX $R2 24
  !insertmacro NEBULA_PX $R4 160
  ${NSD_CreateLabel} $R3 $R1 $R4 $R2 "Desktop shortcut"
  Pop $0
  ${NSD_AddStyle} $0 0x300
  SetCtlColors $0 ${NEBULA_TEXT} ${NEBULA_BG}
  SendMessage $0 ${WM_SETFONT} $NebulaFontBody 1
  ${NSD_OnClick} $0 NebulaShortcutClick

  ; Install: the same as the (hidden) Install button of the window
  !insertmacro NEBULA_GOLD_BUTTON $0 "Install" 120 0
  ${NSD_OnClick} $0 NebulaNextClick

  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Install"

  nsDialogs::Show
FunctionEnd

; Next / Install / Finish: posted, not sent, so the page is not torn down from inside its own
; click handler
Function NebulaNextClick
  Pop $0 ; the clicked control
  System::Call 'user32::PostMessage(p $HWNDPARENT, i ${WM_COMMAND}, p 1, p 0)'
FunctionEnd

Function NebulaShowShortcut
  ${If} $NebulaShortcut = 1
    SetCtlColors $NebulaCheck ${NEBULA_ON_GOLD} ${NEBULA_GOLD}
    SendMessage $NebulaCheck ${WM_SETTEXT} 0 "STR:✓"
  ${Else}
    SetCtlColors $NebulaCheck ${NEBULA_TEXT} ${NEBULA_FIELD}
    SendMessage $NebulaCheck ${WM_SETTEXT} 0 "STR:"
  ${EndIf}
  System::Call 'user32::InvalidateRect(p $NebulaCheck, p 0, i 1)'
FunctionEnd

Function NebulaShortcutClick
  Pop $0 ; the clicked control
  IntOp $NebulaShortcut $NebulaShortcut ^ 1
  Call NebulaShowShortcut
FunctionEnd

Function NebulaBrowseClick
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
  ${NSD_SetText} $NebulaPath "   $INSTDIR"
FunctionEnd

Function NebulaPageLeave
  ; Straight to the install page (see NEBULA_PAGES_TO_INSTALL)
  SendMessage $HWNDPARENT ${NEBULA_WM_NOTIFY_OUTER_NEXT} ${NEBULA_PAGES_TO_INSTALL} 0
  Abort
FunctionEnd

; The install page: step 2, "Installing…", the status line and a gold progress line. Inserted at
; the start of NSIS_HOOK_PREINSTALL, which runs while that page is showing (also for the in-app
; updater). It moves on to the finish page by itself when the copy is done; a failed install
; stays on this page, with the window's close button.
!macro NEBULA_STYLE_INSTALL_PAGE
  ${IfNot} ${Silent}
    Call NebulaStyleInstallPage
    SetAutoClose true
  ${EndIf}
!macroend

Function NebulaStyleInstallPage
  Push $0
  Push $1
  Push $2
  Push $3
  Push $R8
  Push $R9
  Call NebulaHideChrome
  Push 2
  Call NebulaSetStep
  Push "Installing…"
  Call NebulaSetTitle
  FindWindow $NebulaPage "#32770" "" $HWNDPARENT
  Push ${NEBULA_PAGE_Y_TITLED}
  Call NebulaPlacePage
  Call NebulaPageSize
  StrCpy $0 $NebulaPage
  ${If} $0 <> 0
    ; no "Show details" button or file list
    GetDlgItem $1 $0 1027
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $0 1016
    ShowWindow $1 ${SW_HIDE}
    ; status line
    !insertmacro NEBULA_PX $2 20
    GetDlgItem $1 $0 1006
    System::Call 'user32::SetWindowPos(p r1, p 0, i 0, i 0, i $R8, i r2, i 0x14)'
    SendMessage $1 ${WM_SETFONT} $NebulaFontBody 1
    SetCtlColors $1 ${NEBULA_MUTED} ${NEBULA_BG}
    ; the gold line; a themed progress bar ignores colours, so its theme goes first
    !insertmacro NEBULA_PX $2 30
    !insertmacro NEBULA_PX $3 6
    GetDlgItem $1 $0 1004
    System::Call 'uxtheme::SetWindowTheme(p r1, w " ", w " ")'
    System::Call 'user32::GetWindowLongW(p r1, i -16) i .r2'
    IntOp $2 $2 & 0xFF7FFFFF ; no border
    System::Call 'user32::SetWindowLongW(p r1, i -16, i r2)'
    System::Call 'user32::SetWindowLongW(p r1, i -20, i 0)'
    !insertmacro NEBULA_PX $2 30
    System::Call 'user32::SetWindowPos(p r1, p 0, i 0, i r2, i $R8, i r3, i 0x34)'
    SendMessage $1 ${NEBULA_PBM_SETBARCOLOR} 0 ${NEBULA_BAR}
    SendMessage $1 ${NEBULA_PBM_SETBKCOLOR} 0 ${NEBULA_BAR_BG}
    !insertmacro NEBULA_ROUND $1 6
    System::Call 'user32::InvalidateRect(p r0, p 0, i 1)'
  ${EndIf}
  Pop $R9
  Pop $R8
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; The finish page: step 3, "Ready to make music", a line of text, Close and a gold Launch. Modern
; UI's own text, picture and two checkboxes (run the app, desktop shortcut) are hidden: the
; shortcut checkbox takes the start page's choice, and Launch ticks the run checkbox, so Modern
; UI's leave function does both. NSIS_HOOK_PREFINISHPAGE is Tauri's hook right before the finish
; page (Tauri bundler 2.11+).
Function NebulaFinishShow
  Push $0
  Push $1
  Push $2
  Call NebulaHideChrome
  Push 3
  Call NebulaSetStep
  Push "Ready to make music"
  Call NebulaSetTitle
  ; the page is the parent of a control made on it (the install page can still be there too)
  ${NSD_CreateLabel} 0 0 1 1 ""
  Pop $1
  System::Call 'user32::GetParent(p r1) p .r0'
  StrCpy $NebulaPage $0
  Push ${NEBULA_PAGE_Y_TITLED}
  Call NebulaPlacePage
  Call NebulaPageSize
  ; hide Modern UI's controls; the first checkbox is "run", the second "desktop shortcut"
  StrCpy $NebulaRun ""
  StrCpy $2 0
  System::Call 'user32::GetWindow(p r0, i 5) p .r1'
  ${DoWhile} $1 <> 0
    ShowWindow $1 ${SW_HIDE}
    System::Call 'user32::GetWindow(p r1, i 2) p .r1'
  ${Loop}
  ${Do}
    FindWindow $2 "Button" "" $0 $2
    ${If} $2 = 0
      ${Break}
    ${EndIf}
    ${If} $NebulaRun == ""
      StrCpy $NebulaRun $2
      SendMessage $2 ${BM_SETCHECK} ${BST_UNCHECKED} 0
    ${Else}
      SendMessage $2 ${BM_SETCHECK} $NebulaShortcut 0
    ${EndIf}
  ${Loop}

  !insertmacro NEBULA_PX $R5 40
  ${NSD_CreateLabel} 0 0 $R8 $R5 "$(^Name) is installed. It keeps itself up to date from here on."
  Pop $1
  SetCtlColors $1 ${NEBULA_MUTED} ${NEBULA_BG}
  SendMessage $1 ${WM_SETFONT} $NebulaFontBody 1

  !insertmacro NEBULA_GOLD_BUTTON $1 "Launch" 120 0
  ${NSD_OnClick} $1 NebulaLaunchClick
  ; Close, left of Launch
  !insertmacro NEBULA_PX $R1 128
  !insertmacro NEBULA_PX $R2 96
  !insertmacro NEBULA_PX $R3 38
  IntOp $R4 $R8 - $R1
  IntOp $R4 $R4 - $R2
  IntOp $R5 $R9 - $R3
  !insertmacro NEBULA_FIELD_BUTTON $1 "Close" $R4 $R5 $R2 $R3
  ${NSD_OnClick} $1 NebulaNextClick
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function NebulaLaunchClick
  ${If} $NebulaRun != ""
    SendMessage $NebulaRun ${BM_SETCHECK} ${BST_CHECKED} 0
  ${EndIf}
  Call NebulaNextClick
FunctionEnd

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW NebulaFinishShow
!macroend
