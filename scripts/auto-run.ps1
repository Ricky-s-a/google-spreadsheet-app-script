# 自動化の入口（Windows のタスク スケジューラから、10分おきに呼ぶ）。
#
# まず scripts/next-issue.js で次の一手を決め、Claude が要るとき（triage / develop / file）だけ
# `claude -p "/orchestrator auto"` を起動する。待機・停止・何もないときは、Claude を起動しない（credits を使わない）。
# 毎回新しい会話で始まるので、会話が長くなって入力が増えることもない。
#
# 登録の例（PowerShell。<リポジトリのパス> は置き換える）:
#   $a = New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -File "<リポジトリのパス>\scripts\auto-run.ps1"'
#   $t = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 10)
#   $s = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew
#   Register-ScheduledTask -TaskName 'gsas-automation' -Action $a -Trigger $t -Settings $s
# 止めるとき：リポジトリ直下に STOP を置く（次の回から Claude を起動しない）。登録ごと消すなら Unregister-ScheduledTask。
#
# 引数:
#   -Model <名前>  Claude のモデル（例：sonnet）。省略すると、Claude Code の既定のモデル。
param([string]$Model = '')

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Split-Path $PSScriptRoot -Parent)
$log = '.automation.log'

function Write-Log([string]$text) {
  Add-Content -Path $log -Value "$(Get-Date -Format s) $text" -Encoding utf8
}

# 前の回がまだ動いていれば、何もしない（同じ Issue を2回で同時に進めないため）
$mutex = New-Object System.Threading.Mutex($false, 'Local\google-spreadsheet-app-script-automation')
if (-not $mutex.WaitOne(0)) {
  Write-Log 'skip: 前の回がまだ動いている'
  exit 0
}

try {
  $decision = (node scripts/next-issue.js) -join "`n"
  $code = $LASTEXITCODE
  $action = ''
  try { $action = ($decision | ConvertFrom-Json).action } catch { $action = 'unknown' }
  Write-Log "next-issue: $action (exit=$code)"
  if ($code -ne 0) { exit 0 }

  $claudeArgs = @('-p', '/orchestrator auto', '--permission-mode', 'auto')
  if ($Model) { $claudeArgs += @('--model', $Model) }
  $out = & claude @claudeArgs 2>&1 | Out-String
  Add-Content -Path $log -Value $out -Encoding utf8
  Write-Log "claude: exit=$LASTEXITCODE"
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
