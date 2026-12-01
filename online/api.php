<?php
// Front controller voor /api/* (via .htaccess-rewrite, of api.php/api/... / api.php?__path=/api/... zonder mod_rewrite).
declare(strict_types=1);

require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/api.php';

$script = (string) ($_SERVER['SCRIPT_NAME'] ?? '/api.php');
$base = rtrim(str_replace('\\', '/', dirname($script)), '/');
if (!empty($_SERVER['PATH_INFO'])) {
    $path = (string) $_SERVER['PATH_INFO'];
} elseif (!empty($_GET['__path'])) {
    $path = (string) $_GET['__path'];
} else {
    $uri = (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
    $path = $base !== '' && strpos($uri, $base) === 0 ? substr($uri, strlen($base)) : $uri;
}
$path = '/' . ltrim($path, '/');

try {
    [$cfg, $store] = bm_open();
} catch (Throwable $e) {
    bm_json(500, ['ok' => false, 'error' => $e->getMessage() === 'config_missing' ? 'config_missing' : 'storage_error']);
    exit;
}

(new Api($cfg, $store, $base))->handle((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'), $path);
