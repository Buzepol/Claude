<?php
// ALLEEN voor lokaal testen met `php -S 127.0.0.1:8080 -t online online/router-dev.php`.
// Emuleert de .htaccess-regels. Niet uploaden (het build-script laat dit bestand weg).
$uri = (string) parse_url((string) $_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('#^/(lib|data|download/files)(/|$)|^/config\.php$|^/router-dev\.php$|/\.#', $uri)) {
    http_response_code(403);
    echo 'Forbidden';
    return true;
}
if (strpos($uri, '/api/') === 0) {
    $_SERVER['SCRIPT_NAME'] = '/api.php';
    $_SERVER['PATH_INFO'] = $uri;
    require __DIR__ . '/api.php';
    return true;
}
if ($uri !== '/' && is_dir(__DIR__ . $uri) && is_file(__DIR__ . rtrim($uri, '/') . '/index.php')) {
    $_SERVER['SCRIPT_NAME'] = rtrim($uri, '/') . '/index.php';
    chdir(__DIR__ . $uri);
    require __DIR__ . rtrim($uri, '/') . '/index.php';
    return true;
}
if ($uri !== '/' && is_file(__DIR__ . $uri)) {
    return false;
}
// Frontend uit de repo (in productie staat die in deze map zelf).
$front = realpath(__DIR__ . '/../shared-frontend');
$file = realpath($front . ($uri === '/' ? '/index.html' : $uri));
if ($front && $file && strpos($file, $front) === 0 && is_file($file)) {
    $types = ['html' => 'text/html; charset=utf-8', 'js' => 'text/javascript; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'svg' => 'image/svg+xml', 'json' => 'application/json', 'png' => 'image/png'];
    header('Content-Type: ' . ($types[pathinfo($file, PATHINFO_EXTENSION)] ?? 'application/octet-stream'));
    readfile($file);
    return true;
}
http_response_code(404);
echo 'Not found';
return true;
