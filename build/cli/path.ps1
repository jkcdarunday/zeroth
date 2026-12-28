# Puts the folder of the commands into the PATH of the user, or takes it out: path.ps1 add|remove. Run by the installer.
param([string]$what)
$ErrorActionPreference = 'Stop'
$bin = $PSScriptRoot
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
# Read as it is written, or things like %USERPROFILE% in it would be replaced for good.
$now = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$rest = @($now -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ne $bin })
if ($what -eq 'add') { $rest += $bin }
$new = $rest -join ';'
if ($new -ne $now) {
  $key.SetValue('Path', $new, 'ExpandString')
  # Setting any variable this way tells the running programs that there is news.
  [Environment]::SetEnvironmentVariable('ZerothNews', '1', 'User'); [Environment]::SetEnvironmentVariable('ZerothNews', $null, 'User')
}
