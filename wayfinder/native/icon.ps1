param([string]$OutDirectory)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object Drawing.Bitmap 128,128
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = 'AntiAlias'
$ink = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#12594f'))
$light = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#fff8e5'))
$gold = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#f6ae61'))
$graphics.FillEllipse($ink,1,1,126,126)
$graphics.FillPolygon($light,[Drawing.Point[]]@('16,82','55,27','75,58','87,42','114,83','74,70','58,62'))
$graphics.FillPolygon($gold,[Drawing.Point[]]@('29,92','60,72','93,88','64,84','52,106','50,91'))
$graphics.FillEllipse($gold,76,19,16,16)
$graphics.Dispose()
$png=Join-Path $OutDirectory 'UI/icon.png'
$bitmap.Save($png,[Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()
$bytes=[IO.File]::ReadAllBytes($png)
$ico=[IO.BinaryWriter]::new([IO.File]::Open((Join-Path $OutDirectory 'Wayfinder.ico'),[IO.FileMode]::Create))
try {
  $ico.Write([byte[]]@(0,0,1,0,1,0,128,128,0,0,1,0,32,0))
  $ico.Write([int]$bytes.Length)
  $ico.Write([int]22)
  $ico.Write($bytes)
} finally { $ico.Dispose() }
