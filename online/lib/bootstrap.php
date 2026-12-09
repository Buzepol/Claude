<?php
// Laadt configuratie en opent de database. Geen output.
declare(strict_types=1);

require_once __DIR__ . '/store.php';

// Zoekvolgorde config: env BM_CONFIG, buiten de webroot, naast de app.
function bm_config_candidates(): array
{
    $c = [];
    $env = getenv('BM_CONFIG');
    if ($env) {
        $c[] = $env;
    }
    $docroot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
    if ($docroot !== '') {
        $c[] = dirname($docroot) . '/buzepol-markers/config.php';
    }
    $c[] = dirname(__DIR__) . '/config.php';
    return $c;
}

function bm_load_config(): array
{
    foreach (bm_config_candidates() as $f) {
        if (is_file($f)) {
            $cfg = require $f;
            if (is_array($cfg)) {
                $cfg['_file'] = $f;
                return $cfg + [
                    'admin_password_hash' => '', 'api_key' => '', 'pin' => '', 'sync_token' => '',
                    'timezone' => 'Europe/Amsterdam', 'data_dir' => '', 'version_file' => dirname(__DIR__) . '/version.json',
                ];
            }
        }
    }
    throw new RuntimeException('config_missing');
}

// Datamap: config data_dir > buiten webroot > ./data (afgeschermd met .htaccess).
function bm_data_dir(array $cfg): string
{
    $cands = [];
    if (!empty($cfg['data_dir'])) {
        $cands[] = rtrim((string) $cfg['data_dir'], '/');
    }
    $docroot = rtrim((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
    if ($docroot !== '') {
        $cands[] = dirname($docroot) . '/buzepol-markers-data';
    }
    $cands[] = dirname(__DIR__) . '/data';
    foreach ($cands as $d) {
        if (is_dir($d) && is_writable($d)) {
            return $d;
        }
        if (!file_exists($d) && is_writable(dirname($d)) && @mkdir($d, 0750, true)) {
            return $d;
        }
    }
    throw new RuntimeException('data_dir_not_writable');
}

function bm_open(): array
{
    $cfg = bm_load_config();
    date_default_timezone_set((string) $cfg['timezone']);
    $dir = bm_data_dir($cfg);
    $store = new Store($dir . '/markers.sqlite', 'online');
    return [$cfg, $store, $dir];
}
