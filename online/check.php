<?php
// Controleert of de hosting (Versio) alles heeft wat de Marker Logger nodig heeft.
// Upload, open https://tools.buzepol.nl/markers/check.php en verwijder het bestand daarna weer.
declare(strict_types=1);

require_once __DIR__ . '/lib/bootstrap.php';

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');

function row(string $label, bool $ok, string $detail = ''): string
{
    $c = $ok ? '#3fb950' : '#f85149';
    return '<tr><td>' . htmlspecialchars($label) . '</td><td style="color:' . $c . '">' . ($ok ? 'OK' : 'PROBLEEM') . '</td><td>' . htmlspecialchars($detail) . '</td></tr>';
}

$rows = [];
$rows[] = row('PHP-versie ≥ 8.0', PHP_VERSION_ID >= 80000, PHP_VERSION);
$rows[] = row('PDO', extension_loaded('pdo'), '');
$rows[] = row('pdo_sqlite', extension_loaded('pdo_sqlite'), extension_loaded('pdo_sqlite') ? 'SQLite ' . (class_exists('PDO') ? (new PDO('sqlite::memory:'))->query('select sqlite_version()')->fetchColumn() : '') : 'Vraag Versio om pdo_sqlite of kies een andere PHP-versie in het control panel');
$rows[] = row('mbstring', extension_loaded('mbstring'), '');
$rows[] = row('random_bytes', function_exists('random_bytes'), '');

$docroot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
$outside = $docroot !== '' ? dirname($docroot) : '';
$rows[] = row('Map boven webroot schrijfbaar', $outside !== '' && is_writable($outside), $outside ?: 'onbekend');
$rows[] = row('./data schrijfbaar', is_writable(__DIR__ . '/data'), __DIR__ . '/data');

$cfgFound = '';
foreach (bm_config_candidates() as $f) {
    if (is_file($f)) {
        $cfgFound = $f;
        break;
    }
}
$rows[] = row('config.php gevonden', $cfgFound !== '', $cfgFound ?: 'Nog niet: kopieer config.example.php naar config.php');
if ($cfgFound !== '') {
    try {
        $cfg = bm_load_config();
        $rows[] = row('Datamap', true, bm_data_dir($cfg));
        $rows[] = row('Admin-wachtwoord ingesteld', !empty($cfg['admin_password_hash']), '');
        $rows[] = row('Sync-token lang genoeg', strlen((string) $cfg['sync_token']) >= 20 && strpos((string) $cfg['sync_token'], 'VERVANG') === false, '');
        $rows[] = row('API-key ingesteld', strlen((string) $cfg['api_key']) >= 12 && strpos((string) $cfg['api_key'], 'VERVANG') === false, '');
    } catch (Throwable $e) {
        $rows[] = row('Config/datamap', false, $e->getMessage());
    }
}

$hash = '';
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['pw']) && strlen((string) $_POST['pw']) >= 8) {
    $hash = password_hash((string) $_POST['pw'], PASSWORD_DEFAULT);
}
?><!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Marker Logger — servercheck</title>
<style>body{font:15px system-ui,sans-serif;background:#0d1117;color:#e6edf3;margin:0;padding:16px;max-width:900px}
table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #30363d;padding:6px;vertical-align:top;word-break:break-all}
code,input{font:14px ui-monospace,monospace}input,button{padding:8px;border-radius:6px;border:1px solid #30363d;background:#161b22;color:#e6edf3}
.box{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:12px;margin:16px 0}</style></head>
<body>
<h1>Servercheck Marker Logger</h1>
<table><?= implode('', $rows) ?>
<tr><td>mod_rewrite (/api/…)</td><td id="rw">bezig…</td><td id="rwd"></td></tr></table>

<div class="box">
<h2>Wachtwoord-hash maken</h2>
<form method="post"><input type="password" name="pw" placeholder="nieuw admin-wachtwoord (min. 8)" minlength="8" required> <button>Maak hash</button></form>
<?php if ($hash !== ''): ?><p>Zet dit in config.php bij <code>admin_password_hash</code>:</p><p><code><?= htmlspecialchars($hash) ?></code></p><?php endif; ?>
</div>
<div class="box"><b>Klaar?</b> Verwijder <code>check.php</code> weer via de bestandsbeheerder.</div>
<script>
fetch('api/time').then(r => r.json()).then(j => {
  document.getElementById('rw').innerHTML = j.ok ? '<span style="color:#3fb950">OK</span>' : '<span style="color:#f85149">PROBLEEM</span>';
  document.getElementById('rwd').textContent = j.ok ? 'API bereikbaar via /api/' : JSON.stringify(j);
}).catch(() => fetch('api.php?__path=/api/time').then(r => r.json()).then(() => {
  document.getElementById('rw').innerHTML = '<span style="color:#d29922">ZONDER REWRITE</span>';
  document.getElementById('rwd').textContent = 'mod_rewrite werkt niet; de app valt terug op api.php?__path=… (werkt ook).';
}).catch(() => { document.getElementById('rw').textContent = 'PROBLEEM'; }));
</script>
</body></html>
