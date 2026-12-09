<?php
// Downloadpagina (login met admin-wachtwoord; met het sync-token als Bearer kan ook een script downloaden).
declare(strict_types=1);

require_once dirname(__DIR__) . '/lib/bootstrap.php';
require_once dirname(__DIR__) . '/lib/api.php';

try {
    [$cfg, $store] = bm_open();
} catch (Throwable $e) {
    http_response_code(500);
    echo 'Configuratie ontbreekt (zie check.php).';
    exit;
}

$secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
session_name('bm_dl');
session_set_cookie_params(['lifetime' => 0, 'path' => rtrim(dirname((string) $_SERVER['SCRIPT_NAME']), '/') . '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Lax']);
session_start();

$filesDir = __DIR__ . '/files';
$bearer = '';
$h = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
if (preg_match('/^Bearer\s+(.+)$/i', $h, $m)) {
    $bearer = trim($m[1]);
}
$authed = !empty($_SESSION['bm_dl_ok']) || ($bearer !== '' && bm_safe_equal($bearer, (string) $cfg['sync_token']));
$error = '';

if (!$authed && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $k = 'rl:dl:' . $ip;
    $b = json_decode((string) $store->getKv($k), true) ?: ['n' => 0, 't' => time()];
    if (time() - $b['t'] > 600) {
        $b = ['n' => 0, 't' => time()];
    }
    if ($b['n'] >= 10) {
        $error = 'Te veel pogingen, probeer het over 10 minuten opnieuw.';
    } elseif (!empty($cfg['admin_password_hash']) && password_verify((string) ($_POST['password'] ?? ''), (string) $cfg['admin_password_hash'])) {
        session_regenerate_id(true);
        $_SESSION['bm_dl_ok'] = true;
        $authed = true;
    } else {
        $b['n']++;
        $error = 'Onjuist wachtwoord.';
    }
    $store->setKv($k, json_encode($b));
}

if ($authed && isset($_GET['f'])) {
    $name = basename((string) $_GET['f']);
    $file = $filesDir . '/' . $name;
    if (!preg_match('/^[A-Za-z0-9._-]+\.zip$/', $name) || !is_file($file)) {
        http_response_code(404);
        echo 'Niet gevonden';
        exit;
    }
    header('Content-Type: application/zip');
    header('Content-Length: ' . filesize($file));
    header('Content-Disposition: attachment; filename="' . $name . '"');
    header('Cache-Control: no-store');
    readfile($file);
    exit;
}

if ($authed && isset($_GET['logout'])) {
    $_SESSION = [];
    session_destroy();
    header('Location: ./');
    exit;
}

$version = json_decode((string) @file_get_contents(dirname(__DIR__) . '/version.json'), true) ?: [];
$zips = $authed ? array_reverse(glob($filesDir . '/*.zip') ?: []) : [];
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Frame-Options: DENY');
?><!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Marker Logger — download</title>
<style>
body{font:16px system-ui,-apple-system,sans-serif;background:#0d1117;color:#e6edf3;margin:0;padding:24px 16px;display:flex;justify-content:center}
main{max-width:640px;width:100%}a{color:#58a6ff}.card{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:20px;margin:16px 0}
input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #30363d;background:#0d1117;color:#e6edf3;width:100%;box-sizing:border-box;margin:6px 0}
button{background:#238636;border-color:#2ea043;cursor:pointer}.err{color:#f85149}code{background:#0d1117;padding:2px 6px;border-radius:4px}
li{margin:8px 0}
</style></head><body><main>
<h1>Buzepol Marker Logger</h1>
<?php if (!$authed): ?>
<div class="card"><form method="post">
<label>Wachtwoord<input type="password" name="password" autofocus required></label>
<?php if ($error): ?><p class="err"><?= htmlspecialchars($error) ?></p><?php endif; ?>
<button>Inloggen</button></form></div>
<?php else: ?>
<div class="card">
<h2>Download voor Mac</h2>
<?php if (!$zips): ?><p>Nog geen zip geüpload in <code>download/files/</code>.</p><?php endif; ?>
<ul><?php foreach ($zips as $z): $n = basename($z); ?>
<li><a href="?f=<?= rawurlencode($n) ?>"><?= htmlspecialchars($n) ?></a> (<?= number_format(filesize($z) / 1024, 0, ',', '.') ?> kB)
<?php if (($version['file'] ?? '') === $n): ?> — <b>nieuwste (<?= htmlspecialchars((string) $version['version']) ?>)</b><?php endif; ?></li>
<?php endforeach; ?></ul>
</div>
<div class="card">
<h2>Eerste start</h2>
<ol>
<li>Pak de zip uit en sleep <code>Buzepol Markers.app</code> naar <b>Programma's</b>.</li>
<li>Rechtsklik op de app → <b>Open</b> → nogmaals <b>Open</b> (eenmalig, de app is niet door Apple ondertekend).<br>
Of in Terminal: <code>xattr -dr com.apple.quarantine "/Applications/Buzepol Markers.app"</code></li>
<li>De eerste keer downloadt de app de Node-runtime (±50 MB, internet nodig). Daarna werkt alles offline.</li>
<li>De browser opent <a href="http://127.0.0.1:8787/">http://127.0.0.1:8787/</a>: stel een admin-wachtwoord in.</li>
<li>Automatisch starten bij inloggen: Systeeminstellingen → Algemeen → Inlogonderdelen → <b>+</b> → kies de app.</li>
</ol>
<p>Bijwerken: download de nieuwe zip en vervang de app. Je data blijft bewaard. Volledige handleiding: <code>README.txt</code> in de zip.</p>
</div>
<p><a href="?logout=1">Uitloggen</a> · <a href="../">Naar de web-app</a></p>
<?php endif; ?>
</main></body></html>
