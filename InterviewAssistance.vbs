' Starts InterviewAssistance with no windows at all: run.bat without its window, which logs to logs\launcher.log.
' The panel is hidden from screen shares; this keeps the command prompts that run it out of them too.
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
shell.Run "cmd /c .\run.bat hidden", 0, False
