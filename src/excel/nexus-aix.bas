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
    SheetGuide = "안내"
End Function
Private Function SheetBefore() As String
    SheetBefore = "이관전입력"
End Function
Private Function SheetAfter() As String
    SheetAfter = "이관후입력"
End Function
Private Function SheetEngine() As String
    SheetEngine = "_engine"
End Function
Private Function ResultPrefixVerify() As String
    ResultPrefixVerify = "완료_"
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
        MsgBox "이관 전 입력이 비어 있습니다." & vbLf & """이관 전 파일 불러오기""로 collect.sh 결과 파일을 넣거나 '이관전입력' 시트 A4 셀에 붙여 넣으세요.", vbExclamation, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    RunAndImport "plan"
End Sub

Public Sub MakeReport()
    If CountLines(SheetBefore()) = 0 Or CountLines(SheetAfter()) = 0 Then
        MsgBox "완료 보고서에는 이관 전과 이관 후 결과가 모두 필요합니다." & vbLf & "'이관전입력'에는 계획 때 쓴 결과, '이관후입력'에는 작업 후 다시 수집한 결과를 넣으세요.", vbExclamation, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    RunAndImport "verify"
End Sub

Public Sub ClearResults()
    If MsgBox("만들어진 결과 시트(계획, 런북, 완료 보고서 등)를 모두 지울까요?" & vbLf & "입력 시트는 그대로 둡니다.", vbQuestion + vbYesNo, "MAKUS NEXUS AIX") <> vbYes Then Exit Sub
    DeleteResultSheets "all"
    ThisWorkbook.Worksheets(SheetGuide()).Activate
End Sub

Public Sub ClearInputs()
    If MsgBox("'이관전입력'과 '이관후입력' 시트의 내용을 모두 지울까요?", vbQuestion + vbYesNo, "MAKUS NEXUS AIX") <> vbYes Then Exit Sub
    ClearSheet SheetBefore()
    ClearSheet SheetAfter()
    ThisWorkbook.Worksheets(SheetGuide()).Activate
End Sub

' ------------------------------------------------------------------ input
Private Sub LoadFiles(ByVal shName As String)
    Dim f As Variant, i As Long, ws As Worksheet, n As Long, names As String
    f = Application.GetOpenFilename("수집 결과 (*.txt;*.log;*.out),*.txt;*.log;*.out,모든 파일 (*.*),*.*", 1, "collect.sh 결과 파일 선택 (여러 개 선택 가능)", , True)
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
    MsgBox (UBound(f) - LBound(f) + 1) & "개 파일, " & Format(n, "#,##0") & "줄을 '" & shName & "' 시트에 넣었습니다." & names, vbInformation, "MAKUS NEXUS AIX"
    Exit Sub
fail:
    Application.StatusBar = False
    Application.ScreenUpdating = True
    MsgBox "파일을 읽지 못했습니다: " & Err.Description, vbCritical, "MAKUS NEXUS AIX"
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
    If r + n > ws.Rows.Count Then Err.Raise vbObjectError + 1, , "시트 행 수가 부족합니다. 입력을 나눠서 넣으세요."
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
    curName = "붙여넣기"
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
        MsgBox "Microsoft Edge 또는 Chrome을 찾지 못했습니다." & vbLf & "MAKUS NEXUS AIX 엑셀판은 분석 엔진을 PC의 Edge로 실행합니다. Edge가 설치된 Windows PC에서 사용하거나, nexus-aix.html을 쓰세요.", vbCritical, "MAKUS NEXUS AIX"
        Exit Sub
    End If
    On Error GoTo fail
    Application.Cursor = 2   ' xlWait
    Application.StatusBar = "MAKUS NEXUS AIX: 입력을 준비하는 중..."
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

    Application.StatusBar = "MAKUS NEXUS AIX: 분석 중 (Edge 백그라운드 실행)..."
    cmd = "cmd /c """ & """" & exe & """ --headless --disable-gpu --no-first-run --no-default-browser-check --disable-extensions --disable-sync" & _
        " --user-data-dir=""" & folder & "\profile"" --timeout=180000 --dump-dom """ & FileUrl(folder & "\run.html") & """ > """ & outTxt & """ 2> """ & errTxt & """" & """"
    t0 = Timer
    CreateObject("WScript.Shell").Run cmd, 0, True

    If Not fso.FileExists(outTxt) Then Err.Raise vbObjectError + 2, , "Edge 실행 결과가 없습니다." & vbLf & TailOf(errTxt)
    res = ReadUtf8(outTxt)
    p = InStr(1, res, "SANMIG_ERR:")
    If p > 0 Then
        q = InStr(p, res, ":SANMIG_END")
        If q = 0 Then q = Len(res) + 1
        Err.Raise vbObjectError + 3, , HtmlText(Mid$(res, p + 11, q - p - 11))
    End If
    p = InStr(1, res, "SANMIG_B64:")
    If p = 0 Then Err.Raise vbObjectError + 4, , "분석 결과를 받지 못했습니다. Edge가 정책으로 막혀 있을 수 있습니다." & vbLf & TailOf(errTxt) & vbLf & Left$(res, 300)
    q = InStr(p, res, ":SANMIG_END")
    b64 = Mid$(res, p + 11, q - p - 11)
    p = InStr(q, res, "SANMIG_INFO:")
    If p > 0 Then
        q = InStr(p, res, ":SANMIG_END")
        If q > 0 Then info = HtmlText(Mid$(res, p + 12, q - p - 12))
    End If

    Application.StatusBar = "MAKUS NEXUS AIX: 결과 시트를 만드는 중..."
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
        msg = "완료 보고서를 만들었습니다 ('완료_' 시트들)."
    Else
        msg = "계획을 만들었습니다 ('요약', '런북' 등 시트)."
    End If
    MsgBox msg & vbLf & vbLf & info & vbLf & vbLf & "이 통합문서를 다른 이름으로 저장해 두세요.", vbInformation, "MAKUS NEXUS AIX"
    Exit Sub
fail:
    Application.StatusBar = False
    Application.Cursor = -4143
    Application.ScreenUpdating = True
    Application.DisplayAlerts = True
    MsgBox "처리하지 못했습니다:" & vbLf & Err.Description, vbCritical, "MAKUS NEXUS AIX"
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

' mode "plan": plan sheets, "verify": "완료_" sheets, "all": both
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
