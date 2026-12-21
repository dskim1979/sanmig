Attribute VB_Name = "nexus_aix"
Option Explicit

' MAKUS NEXUS AIX Excel edition.
' The analysis engine is the same JavaScript as nexus-aix.html. It is stored in the hidden
' sheet "_engine" and runs in headless Microsoft Edge (or Chrome) on this PC.
' Nothing is sent anywhere. This macro never runs any command on AIX.
'
' Build note: string literals with Korean text are converted to K("\uXXXX") calls by
' build.js so that this module is pure ASCII and imports on any Windows code page.

Private Const MARK As String = "### nexus-aix-file: "
Private Const OLD_MARK As String = "### sanmig-file: "   ' input sheets filled by sanmig 1.0.0
Private Const FIRST_ROW As Long = 4
Private Const MAX_COLS As Long = 30

' ------------------------------------------------------------------ sheet names
Private Function SheetGuide() As String
    SheetGuide = K("\uC548\uB0B4")
End Function
Private Function SheetBefore() As String
    SheetBefore = K("\uC774\uAD00\uC804\uC785\uB825")
End Function
Private Function SheetAfter() As String
    SheetAfter = K("\uC774\uAD00\uD6C4\uC785\uB825")
End Function
Private Function SheetEngine() As String
    SheetEngine = "_engine"
End Function
Private Function ResultPrefixVerify() As String
    ResultPrefixVerify = K("\uC644\uB8CC_")
End Function

' ------------------------------------------------------------------ buttons
Public Sub LoadBefore()
    LoadFiles SheetBefore()
End Sub

Public Sub LoadAfter()
    LoadFiles SheetAfter()
End Sub

Public Sub MakePlan()
    If CountLines(SheetBefore()) = 0 Then
        MsgBox K("\uC774\uAD00 \uC804 \uC785\uB825\uC774 \uBE44\uC5B4 \uC788\uC2B5\uB2C8\uB2E4.") & vbLf & K("""\uC774\uAD00 \uC804 \uD30C\uC77C \uBD88\uB7EC\uC624\uAE30""\uB85C collect.sh \uACB0\uACFC \uD30C\uC77C\uC744 \uB123\uAC70\uB098 '\uC774\uAD00\uC804\uC785\uB825' \uC2DC\uD2B8 A4 \uC140\uC5D0 \uBD99\uC5EC \uB123\uC73C\uC138\uC694."), vbExclamation, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    RunAndImport "plan"
End Sub

Public Sub MakeReport()
    If CountLines(SheetBefore()) = 0 Or CountLines(SheetAfter()) = 0 Then
        MsgBox K("\uC644\uB8CC \uBCF4\uACE0\uC11C\uC5D0\uB294 \uC774\uAD00 \uC804\uACFC \uC774\uAD00 \uD6C4 \uACB0\uACFC\uAC00 \uBAA8\uB450 \uD544\uC694\uD569\uB2C8\uB2E4.") & vbLf & K("'\uC774\uAD00\uC804\uC785\uB825'\uC5D0\uB294 \uACC4\uD68D \uB54C \uC4F4 \uACB0\uACFC, '\uC774\uAD00\uD6C4\uC785\uB825'\uC5D0\uB294 \uC791\uC5C5 \uD6C4 \uB2E4\uC2DC \uC218\uC9D1\uD55C \uACB0\uACFC\uB97C \uB123\uC73C\uC138\uC694."), vbExclamation, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    RunAndImport "verify"
End Sub

Public Sub ClearResults()
    If MsgBox(K("\uB9CC\uB4E4\uC5B4\uC9C4 \uACB0\uACFC \uC2DC\uD2B8(\uACC4\uD68D, \uB7F0\uBD81, \uC644\uB8CC \uBCF4\uACE0\uC11C \uB4F1)\uB97C \uBAA8\uB450 \uC9C0\uC6B8\uAE4C\uC694?") & vbLf & K("\uC785\uB825 \uC2DC\uD2B8\uB294 \uADF8\uB300\uB85C \uB461\uB2C8\uB2E4."), vbQuestion + vbYesNo, "MAKUS NEXUS AIX") <> vbYes Then Exit Sub
    DeleteResultSheets "all"
    ThisWorkbook.Worksheets(SheetGuide()).Activate
End Sub

Public Sub ClearInputs()
    If MsgBox(K("'\uC774\uAD00\uC804\uC785\uB825'\uACFC '\uC774\uAD00\uD6C4\uC785\uB825' \uC2DC\uD2B8\uC758 \uB0B4\uC6A9\uC744 \uBAA8\uB450 \uC9C0\uC6B8\uAE4C\uC694?"), vbQuestion + vbYesNo, "MAKUS NEXUS AIX") <> vbYes Then Exit Sub
    ClearSheet SheetBefore()
    ClearSheet SheetAfter()
    ThisWorkbook.Worksheets(SheetGuide()).Activate
End Sub

' ------------------------------------------------------------------ input
Private Sub LoadFiles(ByVal shName As String)
    Dim f As Variant, i As Long, ws As Worksheet, n As Long, names As String
    f = Application.GetOpenFilename(K("\uC218\uC9D1 \uACB0\uACFC (*.txt;*.log;*.out),*.txt;*.log;*.out,\uBAA8\uB4E0 \uD30C\uC77C (*.*),*.*"), 1, K("collect.sh \uACB0\uACFC \uD30C\uC77C \uC120\uD0DD (\uC5EC\uB7EC \uAC1C \uC120\uD0DD \uAC00\uB2A5)"), , True)
    If Not IsArray(f) Then Exit Sub
    Set ws = ThisWorkbook.Worksheets(shName)
    On Error GoTo fail
    Application.ScreenUpdating = False
    For i = LBound(f) To UBound(f)
        Application.StatusBar = "MAKUS NEXUS AIX: " & FileNameOnly(CStr(f(i)))
        n = n + AppendText(ws, FileNameOnly(CStr(f(i))), ReadUtf8(CStr(f(i))))
        names = names & vbLf & "  " & FileNameOnly(CStr(f(i)))
    Next
    Application.StatusBar = False
    Application.ScreenUpdating = True
    ws.Activate
    MsgBox (UBound(f) - LBound(f) + 1) & K("\uAC1C \uD30C\uC77C, ") & Format(n, "#,##0") & K("\uC904\uC744 '") & shName & K("' \uC2DC\uD2B8\uC5D0 \uB123\uC5C8\uC2B5\uB2C8\uB2E4.") & names, vbInformation, "MAKUS NEXUS AIX"
    Exit Sub
fail:
    Application.StatusBar = False
    Application.ScreenUpdating = True
    MsgBox K("\uD30C\uC77C\uC744 \uC77D\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4: ") & Err.Description, vbCritical, "MAKUS NEXUS AIX"
End Sub

' Appends a file as one line per row in column A, preceded by a marker row with the file name.
Private Function AppendText(ByVal ws As Worksheet, ByVal fname As String, ByVal text As String) As Long
    Dim parts() As String, n As Long, i As Long, r As Long, arr() As Variant
    text = Replace(text, vbCrLf, vbLf)
    text = Replace(text, vbCr, vbLf)
    If Len(text) > 0 Then If Right$(text, 1) = vbLf Then text = Left$(text, Len(text) - 1)
    parts = Split(text, vbLf)
    n = UBound(parts) - LBound(parts) + 1
    If n < 0 Then n = 0
    ReDim arr(1 To n + 1, 1 To 1)
    arr(1, 1) = "'" & MARK & fname
    For i = 1 To n
        ' leading apostrophe keeps every line as text (no formulas, no number or date conversion)
        arr(i + 1, 1) = "'" & Left$(parts(LBound(parts) + i - 1), 32000)
    Next
    r = NextRow(ws)
    If r + n > ws.Rows.Count Then Err.Raise vbObjectError + 1, , K("\uC2DC\uD2B8 \uD589 \uC218\uAC00 \uBD80\uC871\uD569\uB2C8\uB2E4. \uC785\uB825\uC744 \uB098\uB220\uC11C \uB123\uC73C\uC138\uC694.")
    ws.Range(ws.Cells(r, 1), ws.Cells(r + n, 1)).Value = arr
    AppendText = n
End Function

Private Function NextRow(ByVal ws As Worksheet) As Long
    Dim r As Long
    r = ws.Cells(ws.Rows.Count, 1).End(-4162).Row   ' xlUp
    If r < FIRST_ROW Then
        NextRow = FIRST_ROW
    ElseIf r = FIRST_ROW And Len(CStr(ws.Cells(FIRST_ROW, 1).Value)) = 0 Then
        NextRow = FIRST_ROW
    Else
        NextRow = r + 1
    End If
End Function

Private Function LastRow(ByVal ws As Worksheet) As Long
    Dim ur As Range
    Set ur = ws.UsedRange
    LastRow = ur.Row + ur.Rows.Count - 1
End Function

Private Function CountLines(ByVal shName As String) As Long
    Dim ws As Worksheet, r As Long
    Set ws = ThisWorkbook.Worksheets(shName)
    r = LastRow(ws)
    If r < FIRST_ROW Then CountLines = 0: Exit Function
    CountLines = Application.WorksheetFunction.CountA(ws.Range(ws.Cells(FIRST_ROW, 1), ws.Cells(r, MAX_COLS)))
End Function

Private Sub ClearSheet(ByVal shName As String)
    Dim ws As Worksheet, r As Long
    Set ws = ThisWorkbook.Worksheets(shName)
    r = LastRow(ws)
    If r >= FIRST_ROW Then ws.Range(ws.Cells(FIRST_ROW, 1), ws.Cells(r, MAX_COLS)).Clear
    ws.Range(ws.Cells(FIRST_ROW, 1), ws.Cells(ws.Rows.Count, MAX_COLS)).NumberFormat = "@"
End Sub

' Reads an input sheet back into HTML <script type="text/plain"> blocks, one per file marker.
' Text pasted with tabs is split into columns by Excel; the columns are joined back with tabs.
Private Function InputBlocks(ByVal shName As String, ByVal setName As String) As String
    Dim ws As Worksheet, r As Long, lastR As Long, lastC As Long, v As Variant, c As Long
    Dim buf() As String, cnt As Long, out() As String, outN As Long, curName As String, ln As String, endC As Long, s As String
    Set ws = ThisWorkbook.Worksheets(shName)
    lastR = LastRow(ws)
    If lastR < FIRST_ROW Then Exit Function
    lastC = ws.UsedRange.Column + ws.UsedRange.Columns.Count - 1
    If lastC > MAX_COLS Then lastC = MAX_COLS
    If lastC < 1 Then lastC = 1
    If lastR = FIRST_ROW And lastC = 1 Then
        ReDim v(1 To 1, 1 To 1)
        v(1, 1) = ws.Cells(FIRST_ROW, 1).Value
    Else
        v = ws.Range(ws.Cells(FIRST_ROW, 1), ws.Cells(lastR, lastC)).Value
    End If
    ReDim buf(0 To 1023)
    ReDim out(0 To 15)
    curName = K("\uBD99\uC5EC\uB123\uAE30")
    For r = 1 To UBound(v, 1)
        endC = 0
        For c = UBound(v, 2) To 1 Step -1
            If Not IsError(v(r, c)) Then
                If Len(CStr(v(r, c))) > 0 Then endC = c: Exit For
            End If
        Next
        ln = ""
        For c = 1 To endC
            If c > 1 Then ln = ln & vbTab
            If Not IsError(v(r, c)) Then ln = ln & CStr(v(r, c))
        Next
        If Left$(ln, Len(OLD_MARK)) = OLD_MARK Then ln = MARK & Mid$(ln, Len(OLD_MARK) + 1)
        If Left$(ln, Len(MARK)) = MARK Then
            If cnt > 0 Then AddBlock out, outN, setName, curName, buf, cnt
            curName = Mid$(ln, Len(MARK) + 1)
            cnt = 0
        Else
            If cnt > UBound(buf) Then ReDim Preserve buf(0 To 2 * UBound(buf) + 1)
            buf(cnt) = ln
            cnt = cnt + 1
        End If
    Next
    If cnt > 0 Then AddBlock out, outN, setName, curName, buf, cnt
    If outN = 0 Then Exit Function
    ReDim Preserve out(0 To outN - 1)
    InputBlocks = Join(out, "")
End Function

Private Sub AddBlock(ByRef out() As String, ByRef outN As Long, ByVal setName As String, ByVal fname As String, ByRef buf() As String, ByVal cnt As Long)
    Dim part() As String, i As Long
    ReDim part(0 To cnt - 1)
    For i = 0 To cnt - 1
        part(i) = buf(i)
    Next
    If outN > UBound(out) Then ReDim Preserve out(0 To 2 * UBound(out) + 1)
    out(outN) = "<script type=""text/plain"" data-set=""" & setName & """ data-name=""" & HtmlAttr(fname) & """>" & ScriptSafe(Join(part, vbLf)) & "</script>" & vbLf
    outN = outN + 1
End Sub

' ------------------------------------------------------------------ run engine
Private Sub RunAndImport(ByVal mode As String)
    Dim folder As String, html As String, exe As String, cmd As String, outTxt As String, errTxt As String, res As String
    Dim p As Long, q As Long, b64 As String, info As String, msg As String, xlsxPath As String, fso As Object, t0 As Single
    Set fso = CreateObject("Scripting.FileSystemObject")
    exe = FindBrowser()
    If exe = "" Then
        MsgBox K("Microsoft Edge \uB610\uB294 Chrome\uC744 \uCC3E\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.") & vbLf & K("MAKUS NEXUS AIX \uC5D1\uC140\uD310\uC740 \uBD84\uC11D \uC5D4\uC9C4\uC744 PC\uC758 Edge\uB85C \uC2E4\uD589\uD569\uB2C8\uB2E4. Edge\uAC00 \uC124\uCE58\uB41C Windows PC\uC5D0\uC11C \uC0AC\uC6A9\uD558\uAC70\uB098, nexus-aix.html\uC744 \uC4F0\uC138\uC694."), vbCritical, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    On Error GoTo fail
    Application.Cursor = 2   ' xlWait
    Application.StatusBar = K("MAKUS NEXUS AIX: \uC785\uB825\uC744 \uC900\uBE44\uD558\uB294 \uC911...")
    folder = fso.GetSpecialFolder(2).Path & "\nexus-aix"
    If Not fso.FolderExists(folder) Then fso.CreateFolder folder
    outTxt = folder & "\out.txt"
    errTxt = folder & "\err.txt"
    If fso.FileExists(outTxt) Then fso.DeleteFile outTxt, True

    html = "<!doctype html><html><head><meta charset=""utf-8""><title>MAKUS NEXUS AIX</title></head><body>" & vbLf & _
        "<script type=""text/plain"" id=""sanmig-mode"">" & mode & "</script>" & vbLf & _
        "<script type=""text/plain"" id=""sanmig-title"">" & ScriptSafe(GuideValue("C12")) & "</script>" & vbLf & _
        "<script type=""text/plain"" id=""sanmig-pairs"">" & ScriptSafe(GuideValue("C13")) & "</script>" & vbLf & _
        InputBlocks(SheetBefore(), "before")
    If mode = "verify" Then html = html & InputBlocks(SheetAfter(), "after")
    html = html & "<script>" & vbLf & EngineText() & vbLf & "</script></body></html>"
    WriteUtf8 folder & "\run.html", html
    html = ""

    Application.StatusBar = K("MAKUS NEXUS AIX: \uBD84\uC11D \uC911 (Edge \uBC31\uADF8\uB77C\uC6B4\uB4DC \uC2E4\uD589)...")
    cmd = "cmd /c """ & """" & exe & """ --headless --disable-gpu --no-first-run --no-default-browser-check --disable-extensions --disable-sync" & _
        " --user-data-dir=""" & folder & "\profile"" --timeout=180000 --dump-dom """ & FileUrl(folder & "\run.html") & """ > """ & outTxt & """ 2> """ & errTxt & """" & """"
    t0 = Timer
    CreateObject("WScript.Shell").Run cmd, 0, True

    If Not fso.FileExists(outTxt) Then Err.Raise vbObjectError + 2, , K("Edge \uC2E4\uD589 \uACB0\uACFC\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4.") & vbLf & TailOf(errTxt)
    res = ReadUtf8(outTxt)
    p = InStr(1, res, "SANMIG_ERR:")
    If p > 0 Then
        q = InStr(p, res, ":SANMIG_END")
        If q = 0 Then q = Len(res) + 1
        Err.Raise vbObjectError + 3, , HtmlText(Mid$(res, p + 11, q - p - 11))
    End If
    p = InStr(1, res, "SANMIG_B64:")
    If p = 0 Then Err.Raise vbObjectError + 4, , K("\uBD84\uC11D \uACB0\uACFC\uB97C \uBC1B\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. Edge\uAC00 \uC815\uCC45\uC73C\uB85C \uB9C9\uD600 \uC788\uC744 \uC218 \uC788\uC2B5\uB2C8\uB2E4.") & vbLf & TailOf(errTxt) & vbLf & Left$(res, 300)
    q = InStr(p, res, ":SANMIG_END")
    b64 = Mid$(res, p + 11, q - p - 11)
    p = InStr(q, res, "SANMIG_INFO:")
    If p > 0 Then
        q = InStr(p, res, ":SANMIG_END")
        If q > 0 Then info = HtmlText(Mid$(res, p + 12, q - p - 12))
    End If

    Application.StatusBar = K("MAKUS NEXUS AIX: \uACB0\uACFC \uC2DC\uD2B8\uB97C \uB9CC\uB4DC\uB294 \uC911...")
    xlsxPath = folder & "\result_" & Format(Now, "yyyymmdd_hhnnss") & ".xlsx"
    SaveBytes xlsxPath, Base64Bytes(b64)
    ImportResult xlsxPath, mode
    On Error Resume Next
    fso.DeleteFile xlsxPath, True
    fso.DeleteFile folder & "\run.html", True
    On Error GoTo 0

    Application.StatusBar = False
    Application.Cursor = -4143   ' xlDefault
    If mode = "verify" Then
        msg = K("\uC644\uB8CC \uBCF4\uACE0\uC11C\uB97C \uB9CC\uB4E4\uC5C8\uC2B5\uB2C8\uB2E4 ('\uC644\uB8CC_' \uC2DC\uD2B8\uB4E4).")
    Else
        msg = K("\uACC4\uD68D\uC744 \uB9CC\uB4E4\uC5C8\uC2B5\uB2C8\uB2E4 ('\uC694\uC57D', '\uB7F0\uBD81' \uB4F1 \uC2DC\uD2B8).")
    End If
    MsgBox msg & vbLf & vbLf & info & vbLf & vbLf & K("\uC774 \uD1B5\uD569\uBB38\uC11C\uB97C \uB2E4\uB978 \uC774\uB984\uC73C\uB85C \uC800\uC7A5\uD574 \uB450\uC138\uC694."), vbInformation, "MAKUS NEXUS AIX"
    Exit Sub
fail:
    Application.StatusBar = False
    Application.Cursor = -4143
    Application.ScreenUpdating = True
    Application.DisplayAlerts = True
    MsgBox K("\uCC98\uB9AC\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4:") & vbLf & Err.Description, vbCritical, "MAKUS NEXUS AIX"
End Sub

Private Sub ImportResult(ByVal path As String, ByVal mode As String)
    Dim wb As Workbook, first As String, i As Long, afterSh As Object
    Application.ScreenUpdating = False
    Application.DisplayAlerts = False
    DeleteResultSheets mode
    For i = ThisWorkbook.Sheets.Count To 1 Step -1
        If ThisWorkbook.Sheets(i).Visible = -1 Then Set afterSh = ThisWorkbook.Sheets(i): Exit For   ' last visible sheet
    Next
    Set wb = Workbooks.Open(Filename:=path, ReadOnly:=True, AddToMru:=False)
    first = wb.Worksheets(1).Name
    wb.Worksheets.Copy After:=afterSh
    wb.Close SaveChanges:=False
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    ThisWorkbook.Worksheets(first).Activate
    ThisWorkbook.Worksheets(first).Range("A1").Select
End Sub

' mode "plan": plan sheets, "verify": K("\uC644\uB8CC_") sheets, "all": both
Private Sub DeleteResultSheets(ByVal mode As String)
    Dim i As Long, nm As String, isVerify As Boolean, doDel As Boolean
    Application.DisplayAlerts = False
    For i = ThisWorkbook.Worksheets.Count To 1 Step -1
        nm = ThisWorkbook.Worksheets(i).Name
        If nm <> SheetGuide() And nm <> SheetBefore() And nm <> SheetAfter() And nm <> SheetEngine() Then
            isVerify = (Left$(nm, Len(ResultPrefixVerify())) = ResultPrefixVerify())
            doDel = (mode = "all") Or (mode = "verify" And isVerify) Or (mode = "plan" And Not isVerify)
            If doDel Then ThisWorkbook.Worksheets(i).Delete
        End If
    Next
    Application.DisplayAlerts = True
End Sub

Private Function EngineText() As String
    Dim ws As Worksheet, lastR As Long, v As Variant, parts() As String, i As Long
    Set ws = ThisWorkbook.Worksheets(SheetEngine())
    lastR = ws.Cells(ws.Rows.Count, 1).End(-4162).Row
    v = ws.Range(ws.Cells(1, 1), ws.Cells(lastR, 1)).Value
    ReDim parts(0 To lastR - 1)
    For i = 1 To lastR
        parts(i - 1) = CStr(v(i, 1))
    Next
    EngineText = Join(parts, "")
End Function

Private Function GuideValue(ByVal addr As String) As String
    GuideValue = Trim$(CStr(ThisWorkbook.Worksheets(SheetGuide()).Range(addr).Value))
End Function

Private Function FindBrowser() As String
    Dim c As Variant, fso As Object, pf86 As String, pf As String, la As String
    Set fso = CreateObject("Scripting.FileSystemObject")
    pf86 = Environ$("ProgramFiles(x86)")
    pf = Environ$("ProgramFiles")
    la = Environ$("LOCALAPPDATA")
    For Each c In Array(pf86 & "\Microsoft\Edge\Application\msedge.exe", pf & "\Microsoft\Edge\Application\msedge.exe", la & "\Microsoft\Edge\Application\msedge.exe", _
                        pf & "\Google\Chrome\Application\chrome.exe", pf86 & "\Google\Chrome\Application\chrome.exe", la & "\Google\Chrome\Application\chrome.exe")
        If Len(c) > 30 Then
            If fso.FileExists(CStr(c)) Then FindBrowser = CStr(c): Exit Function
        End If
    Next
End Function

' ------------------------------------------------------------------ text helpers
' Decodes \uXXXX escapes (build.js writes Korean text this way to keep the module ASCII).
Private Function K(ByVal s As String) As String
    Dim i As Long, out As String
    i = 1
    Do While i <= Len(s)
        If Mid$(s, i, 2) = "\u" Then
            out = out & ChrW(CLng("&H" & Mid$(s, i + 2, 4) & "&"))
            i = i + 6
        Else
            out = out & Mid$(s, i, 1)
            i = i + 1
        End If
    Loop
    K = out
End Function

Private Function ScriptSafe(ByVal s As String) As String
    ' keep "</script" and "<!--" from ending or changing a <script type="text/plain"> block (runner.js reverses it)
    s = Replace(s, "</", "<\/")
    ScriptSafe = Replace(s, "<!", "<\!")
End Function

Private Function HtmlAttr(ByVal s As String) As String
    s = Replace(s, "&", "&amp;")
    s = Replace(s, """", "&quot;")
    s = Replace(s, "<", "&lt;")
    HtmlAttr = Replace(s, ">", "&gt;")
End Function

Private Function HtmlText(ByVal s As String) As String
    s = Replace(s, "&lt;", "<")
    s = Replace(s, "&gt;", ">")
    s = Replace(s, "&quot;", """")
    HtmlText = Replace(s, "&amp;", "&")
End Function

Private Function FileNameOnly(ByVal p As String) As String
    Dim i As Long
    i = InStrRev(p, "\")
    FileNameOnly = Mid$(p, i + 1)
End Function

Private Function FileUrl(ByVal p As String) As String
    ' file:/// URL with UTF-8 percent-encoding (user folders may have Korean names)
    Dim i As Long, ch As String, code As Long, out As String
    p = Replace(p, "\", "/")
    For i = 1 To Len(p)
        ch = Mid$(p, i, 1)
        code = AscW(ch)
        If code < 0 Then code = code + 65536
        If (code >= 48 And code <= 57) Or (code >= 65 And code <= 90) Or (code >= 97 And code <= 122) Or InStr("/-_.~:", ch) > 0 Then
            out = out & ch
        ElseIf code < &H80& Then
            out = out & "%" & Right$("0" & Hex$(code), 2)
        ElseIf code < &H800& Then
            out = out & "%" & Hex$(&HC0& Or (code \ &H40&)) & "%" & Hex$(&H80& Or (code And &H3F&))
        Else
            out = out & "%" & Hex$(&HE0& Or (code \ &H1000&)) & "%" & Hex$(&H80& Or ((code \ &H40&) And &H3F&)) & "%" & Hex$(&H80& Or (code And &H3F&))
        End If
    Next
    FileUrl = "file:///" & out
End Function

Private Function ReadUtf8(ByVal path As String) As String
    Dim st As Object, s As String
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    st.LoadFromFile path
    s = st.ReadText(-1)
    st.Close
    If Len(s) > 0 Then If AscW(Left$(s, 1)) = &HFEFF Then s = Mid$(s, 2)
    ReadUtf8 = s
End Function

Private Sub WriteUtf8(ByVal path As String, ByVal s As String)
    Dim st As Object
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    st.WriteText s
    st.SaveToFile path, 2
    st.Close
End Sub

Private Function TailOf(ByVal path As String) As String
    On Error Resume Next
    Dim s As String
    s = ReadUtf8(path)
    If Len(s) > 400 Then s = Right$(s, 400)
    TailOf = s
End Function

Private Function Base64Bytes(ByVal s As String) As Byte()
    Dim d As Object, n As Object
    On Error Resume Next
    Set d = CreateObject("MSXML2.DOMDocument.6.0")
    If d Is Nothing Then Set d = CreateObject("MSXML2.DOMDocument")
    On Error GoTo 0
    Set n = d.createElement("b")
    n.DataType = "bin.base64"
    n.Text = s
    Base64Bytes = n.nodeTypedValue
End Function

Private Sub SaveBytes(ByVal path As String, ByRef b() As Byte)
    Dim st As Object
    Set st = CreateObject("ADODB.Stream")
    st.Type = 1
    st.Open
    st.Write b
    st.SaveToFile path, 2
    st.Close
End Sub
