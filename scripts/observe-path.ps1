# Optional Windows companion for the public test. This process never supplies
# balls, modifies clock calibration or changes the WebSocket pass criterion.
param(
    [ValidateRange(5,600)][int]$Seconds = 285,
    [string]$InterfaceAlias = 'Wi-Fi'
)
$ErrorActionPreference = 'Stop'
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -InterfaceAlias $InterfaceAlias |
    Sort-Object RouteMetric | Select-Object -First 1
if (!$route -or $route.NextHop -eq '0.0.0.0') { throw 'No IPv4 gateway on this adapter' }
$target = [System.Net.IPAddress]::Parse($route.NextHop)
$ping = [System.Net.NetworkInformation.Ping]::new()
$http = [System.Net.Http.HttpClient]::new()
$http.Timeout = [TimeSpan]::FromSeconds(4)
$samples = [System.Collections.Generic.List[object]]::new()
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$health = 'https://krikbuzz-live-vtsz.onrender.com/api/health'
$nextGateway = $nextHealth = 0
$gatewayTask = $healthTask = $null
try {
    while ($clock.Elapsed.TotalSeconds -lt $Seconds -or $gatewayTask -or $healthTask) {
        if ($gatewayTask -and $gatewayTask.IsCompleted) {
            $ok = $gatewayTask.IsCompletedSuccessfully -and $gatewayTask.Result.Status -eq 'Success'
            $ms = if ($ok) { $gatewayTask.Result.RoundtripTime } else { $null }
            $samples.Add(@{ path='gateway'; start=$gatewayStart; ms=$ms })
            $gatewayTask = $null
        }
        if ($healthTask -and $healthTask.IsCompleted) {
            $ms = $null
            if ($healthTask.IsCompletedSuccessfully) {
                if ($healthTask.Result.IsSuccessStatusCode) { $ms = $clock.ElapsedMilliseconds - $healthTick }
                $healthTask.Result.Dispose()
            }
            $samples.Add(@{ path='health'; start=$healthStart; ms=$ms })
            $healthTask = $null
        }
        if ($clock.Elapsed.TotalSeconds -lt $Seconds) {
            if (!$gatewayTask -and $clock.ElapsedMilliseconds -ge $nextGateway) {
                $gatewayStart = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                $gatewayTask = $ping.SendPingAsync($target,1500)
                $nextGateway = $clock.ElapsedMilliseconds + 500
            }
            if (!$healthTask -and $clock.ElapsedMilliseconds -ge $nextHealth) {
                $healthStart = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                $healthTick = $clock.ElapsedMilliseconds
                $healthTask = $http.GetAsync($health)
                $nextHealth = $healthTick + 1800
            }
        }
        Start-Sleep -Milliseconds 25
    }
} finally {
    $ping.Dispose()
    $http.Dispose()
}
$null = New-Item -ItemType Directory -Force -Path test-results
$samples | ConvertTo-Json -Compress | Set-Content -LiteralPath test-results/path-observations.json -Encoding utf8NoBOM
Write-Output "Recorded $($samples.Count) samples without adapter or gateway identifiers."
