<?php
// REST-API van de online instance — zelfde contract als local/lib/api.js (zie docs/API.md).
declare(strict_types=1);

final class Req
{
    public string $method;
    public string $path;
    public array $params = [];
    public array $query;
    public array $body = [];
    public ?array $auth = null;
    public ?string $token = null;
    public int $t0;
    public string $ip;
}

function bm_json(int $status, array $obj): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($obj, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
}

function bm_safe_equal(string $a, string $b): bool
{
    return $a !== '' && $b !== '' && hash_equals(hash('sha256', $a), hash('sha256', $b));
}

final class Api
{
    private const COOKIE = 'bm_sess';
    private const TTL = 2592000;

    private array $cfg;
    private Store $store;
    private string $basePath;
    private ?string $setCookie = null;

    public function __construct(array $cfg, Store $store, string $basePath)
    {
        $this->cfg = $cfg;
        $this->store = $store;
        $this->basePath = $basePath;
    }

    // ---------- auth-sessies (kv, zoals lokaal) ----------
    private function kkey(string $t): string
    {
        return 'auth:' . hash('sha256', $t);
    }

    private function createAuth(string $kind, string $name): string
    {
        $t = random_token(24);
        $this->store->setKv($this->kkey($t), json_encode(['kind' => $kind, 'deviceName' => mb_substr($name, 0, 40), 'exp' => now_ms() + self::TTL * 1000]));
        $this->cookie($t, self::TTL);
        return $t;
    }

    private function getAuth(?string $t): ?array
    {
        if (!$t) {
            return null;
        }
        $raw = $this->store->getKv($this->kkey($t));
        if (!$raw) {
            return null;
        }
        $s = json_decode($raw, true);
        if (!is_array($s) || $s['exp'] < now_ms()) {
            $this->store->setKv($this->kkey($t), null);
            return null;
        }
        return ['kind' => $s['kind'], 'deviceName' => $s['deviceName']];
    }

    private function cookie(string $value, int $maxAge): void
    {
        $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? '; Secure' : '';
        $path = $this->basePath === '' ? '/' : $this->basePath . '/';
        $this->setCookie = self::COOKIE . '=' . $value . '; HttpOnly; SameSite=Lax; Path=' . $path . '; Max-Age=' . $maxAge . $secure;
    }

    // ---------- rate limiting (token bucket in kv) ----------
    private function rateOk(string $bucket, string $ip, float $cap, float $perSec): bool
    {
        $k = 'rl:' . $bucket . ':' . $ip;
        $now = microtime(true);
        $raw = $this->store->getKv($k);
        $b = $raw ? json_decode($raw, true) : ['t' => $now, 'tokens' => $cap];
        $tokens = min($cap, $b['tokens'] + ($now - $b['t']) * $perSec);
        $ok = $tokens >= 1;
        if ($ok) {
            $tokens -= 1;
        }
        $this->store->setKv($k, json_encode(['t' => $now, 'tokens' => $tokens]));
        return $ok;
    }

    // ---------- guards ----------
    private function needUser(Req $r): void
    {
        if (!$r->auth) {
            throw new ApiError('login_required', 401);
        }
    }

    private function needAdmin(Req $r): void
    {
        $this->needUser($r);
        if ($r->auth['kind'] !== 'admin') {
            throw new ApiError('admin_required', 403);
        }
    }

    private function needKey(Req $r): void
    {
        $k = (string) ($r->query['key'] ?? ($_SERVER['HTTP_X_API_KEY'] ?? ''));
        if (!bm_safe_equal($k, (string) $this->cfg['api_key'])) {
            throw new ApiError('bad_key', 401);
        }
    }

    private function needSync(): void
    {
        $h = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if ($h === '' && function_exists('getallheaders')) {
            foreach (getallheaders() as $k => $v) {
                if (strtolower($k) === 'authorization') {
                    $h = (string) $v;
                }
            }
        }
        $tok = preg_match('/^Bearer\s+(.+)$/i', $h, $m) ? trim($m[1]) : '';
        if (!bm_safe_equal($tok, (string) $this->cfg['sync_token'])) {
            throw new ApiError('bad_token', 401);
        }
    }

    private function tod(int $ms): string
    {
        return date('H:i:s', intdiv($ms, 1000));
    }

    private static function pub(?array $s): ?array
    {
        return $s ? ['id' => $s['id'], 'name' => $s['name']] : null;
    }

    private function syncStatus(): array
    {
        return ['enabled' => false, 'online' => true, 'lastSyncAt' => null, 'lastError' => null, 'unsynced' => 0];
    }

    private function companionStatus(): array
    {
        $s = $this->store->activeSession();
        $last = $s ? $this->store->lastMarker($s['id']) : null;
        return [
            'ok' => true, 'session' => self::pub($s), 'count' => $s ? $this->store->markerCount($s['id']) : 0,
            'last' => $last ? ['name' => $last['name'], 'color' => $last['color'], 'tod' => $this->tod($last['ts_ms'] + $s['offset_ms'])] : null,
            'sync' => ['enabled' => false, 'online' => true, 'lastSyncAt' => null, 'unsynced' => 0],
        ];
    }

    private function settingsView(): array
    {
        return [
            'apiKey' => $this->cfg['api_key'], 'pin' => $this->cfg['pin'], 'localhostSkipsPin' => false, 'timezone' => $this->cfg['timezone'],
            'port' => null, 'sync' => ['enabled' => false, 'url' => '', 'token' => $this->cfg['sync_token'], 'intervalSec' => 10],
            'hasPassword' => !empty($this->cfg['admin_password_hash']), 'readOnly' => true,
        ];
    }

    private function routes(): array
    {
        $s = $this->store;
        return [
            ['GET', '/api/info', fn (Req $r) => [
                'ok' => true, 'instance' => 'online', 'version' => $this->version(), 'port' => null, 'lan' => [],
                'syncEnabled' => false, 'needsSetup' => false, 'localhost' => false,
                'auth' => $r->auth ? ['kind' => $r->auth['kind'], 'deviceName' => $r->auth['deviceName'], 'implicit' => false] : null,
                'timezone' => $this->cfg['timezone'],
            ]],
            ['GET', '/api/time', fn () => ['ok' => true, 'now' => now_ms()]],
            ['POST', '/api/setup', function () {
                throw new ApiError('already_setup', 409);
            }],
            ['POST', '/api/login', function (Req $r) {
                if (!$this->rateOk('login', $r->ip, 10, 10 / 60)) {
                    throw new ApiError('rate_limited', 429);
                }
                $b = $r->body;
                $kind = null;
                if (isset($b['password']) && !empty($this->cfg['admin_password_hash']) && password_verify((string) $b['password'], (string) $this->cfg['admin_password_hash'])) {
                    $kind = 'admin';
                } elseif (isset($b['pin']) && bm_safe_equal((string) $b['pin'], (string) $this->cfg['pin'])) {
                    $kind = 'device';
                }
                if (!$kind) {
                    throw new ApiError('bad_credentials', 401);
                }
                $name = mb_substr((string) ($b['deviceName'] ?? ($kind === 'admin' ? 'admin' : 'apparaat')), 0, 40);
                $this->createAuth($kind, $name);
                return ['ok' => true, 'auth' => ['kind' => $kind, 'deviceName' => $name]];
            }],
            ['POST', '/api/logout', function (Req $r) {
                if ($r->token) {
                    $this->store->setKv($this->kkey($r->token), null);
                }
                $this->cookie('', 0);
                return ['ok' => true];
            }],
            ['PATCH', '/api/device', function (Req $r) {
                $this->needUser($r);
                $name = trim(mb_substr((string) ($r->body['deviceName'] ?? ''), 0, 40));
                if ($name === '') {
                    throw new ApiError('bad_name');
                }
                $raw = json_decode((string) $this->store->getKv($this->kkey((string) $r->token)), true);
                $raw['deviceName'] = $name;
                $this->store->setKv($this->kkey((string) $r->token), json_encode($raw));
                return ['ok' => true, 'auth' => ['kind' => $r->auth['kind'], 'deviceName' => $name]];
            }],

            // Companion
            ['GET', '/api/m/:id', function (Req $r) use ($s) {
                $this->needKey($r);
                $note = isset($r->query['note']) ? (string) $r->query['note'] : null;
                $o = ['source' => 'companion', 'tsMs' => $r->t0];
                if ($note !== null) {
                    $o['note'] = $note;
                }
                $m = $s->placeFromButton($r->params['id'], $o);
                return ['ok' => true, 'id' => $m['id'], 'name' => $m['name'], 'color' => $m['color'], 'tod' => $this->tod($m['ts_ms'])];
            }, 'companion'],
            ['GET', '/api/undo', function (Req $r) use ($s) {
                $this->needKey($r);
                $a = $s->activeSession();
                if (!$a) {
                    throw new ApiError('no_active_session', 409);
                }
                $m = $s->undoLast($a['id']);
                return ['ok' => true, 'undone' => $m ? ['id' => $m['id'], 'name' => $m['name']] : null];
            }, 'companion'],
            ['GET', '/api/session/start', function (Req $r) use ($s) {
                $this->needKey($r);
                $f = [];
                if (!empty($r->query['name'])) {
                    $f['name'] = (string) $r->query['name'];
                }
                if (!empty($r->query['fps'])) {
                    $f['fps'] = (float) $r->query['fps'];
                }
                return ['ok' => true, 'session' => self::pub($s->startSession($f))];
            }, 'companion'],
            ['GET', '/api/session/stop', function (Req $r) use ($s) {
                $this->needKey($r);
                return ['ok' => true, 'session' => self::pub($s->stopSession())];
            }, 'companion'],
            ['GET', '/api/status', function (Req $r) {
                $this->needKey($r);
                return $this->companionStatus();
            }, 'companion'],

            // Web
            ['GET', '/api/live', function (Req $r) use ($s) {
                $this->needUser($r);
                $sess = !empty($r->query['session']) ? $s->getSession((string) $r->query['session']) : $s->activeSession();
                return [
                    'ok' => true, 'now' => now_ms(), 'session' => $sess, 'active' => self::pub($s->activeSession()),
                    'markers' => $sess ? $s->listMarkers($sess['id']) : [], 'buttons' => $s->listButtons(), 'sync' => $this->syncStatus(),
                ];
            }],
            ['GET', '/api/buttons', function (Req $r) use ($s) {
                $this->needUser($r);
                return ['ok' => true, 'buttons' => $s->listButtons(true)];
            }],
            ['POST', '/api/buttons', function (Req $r) use ($s) {
                $this->needAdmin($r);
                return ['ok' => true, 'button' => $s->createButton($r->body)];
            }],
            ['POST', '/api/buttons/reorder', function (Req $r) use ($s) {
                $this->needAdmin($r);
                if (!isset($r->body['ids']) || !is_array($r->body['ids'])) {
                    throw new ApiError('bad_ids');
                }
                return ['ok' => true, 'buttons' => $s->reorderButtons(array_map('strval', $r->body['ids']))];
            }],
            ['PATCH', '/api/buttons/:id', function (Req $r) use ($s) {
                $this->needAdmin($r);
                return ['ok' => true, 'button' => $s->updateButton($r->params['id'], $r->body)];
            }],
            ['DELETE', '/api/buttons/:id', function (Req $r) use ($s) {
                $this->needAdmin($r);
                $s->deleteButton($r->params['id']);
                return ['ok' => true];
            }],
            ['GET', '/api/sessions', function (Req $r) use ($s) {
                $this->needUser($r);
                return ['ok' => true, 'sessions' => $s->listSessions(), 'active' => self::pub($s->activeSession())];
            }],
            ['POST', '/api/sessions', function (Req $r) use ($s) {
                $this->needUser($r);
                $f = $r->body;
                $start = !empty($f['start']);
                unset($f['start'], $f['status']);
                return ['ok' => true, 'session' => $start ? $s->startSession($f) : $s->createSession($f)];
            }],
            ['POST', '/api/sessions/stop', function (Req $r) use ($s) {
                $this->needUser($r);
                return ['ok' => true, 'session' => $s->stopSession()];
            }],
            ['GET', '/api/sessions/:id', function (Req $r) use ($s) {
                $this->needUser($r);
                $x = $s->getSession($r->params['id']);
                if (!$x) {
                    throw new ApiError('not_found', 404);
                }
                return ['ok' => true, 'session' => $x];
            }],
            ['PATCH', '/api/sessions/:id', function (Req $r) use ($s) {
                $this->needUser($r);
                $p = $r->body;
                unset($p['status']);
                return ['ok' => true, 'session' => $s->updateSession($r->params['id'], $p)];
            }],
            ['DELETE', '/api/sessions/:id', function (Req $r) use ($s) {
                $this->needAdmin($r);
                $s->deleteSession($r->params['id']);
                return ['ok' => true];
            }],
            ['POST', '/api/sessions/:id/activate', function (Req $r) use ($s) {
                $this->needUser($r);
                return ['ok' => true, 'session' => $s->activateSession($r->params['id'])];
            }],
            ['GET', '/api/sessions/:id/markers', function (Req $r) use ($s) {
                $this->needUser($r);
                $x = $s->getSession($r->params['id']);
                if (!$x) {
                    throw new ApiError('not_found', 404);
                }
                return ['ok' => true, 'session' => $x, 'markers' => $s->listMarkers($x['id'])];
            }],
            ['POST', '/api/markers', function (Req $r) use ($s) {
                $this->needUser($r);
                $b = $r->body;
                $delayed = !empty($b['delayed']);
                $est = isset($b['tsEstimate']) ? (int) $b['tsEstimate'] : 0;
                $ts = $delayed && $est > 0 ? $est : $r->t0;
                $clientTs = isset($b['clientTs']) && is_numeric($b['clientTs']) ? (int) $b['clientTs'] : null;
                $sid = !empty($b['sessionId']) ? (string) $b['sessionId'] : null;
                $src = $r->auth['deviceName'] ?: 'web';
                if (!empty($b['buttonId'])) {
                    $o = ['source' => $src, 'tsMs' => $ts, 'delayed' => $delayed, 'clientTsMs' => $clientTs, 'sessionId' => $sid];
                    if (array_key_exists('note', $b) && $b['note'] !== null) {
                        $o['note'] = (string) $b['note'];
                    }
                    $m = $s->placeFromButton((string) $b['buttonId'], $o);
                } else {
                    $sess = $sid ? $s->getSession($sid) : $s->activeSession();
                    if (!$sess) {
                        throw new ApiError('no_active_session', 409);
                    }
                    $m = $s->addMarker([
                        'sessionId' => $sess['id'], 'name' => $b['name'] ?? 'Marker', 'color' => $b['color'] ?? 'blue', 'note' => $b['note'] ?? '',
                        'source' => $src, 'tsMs' => $ts, 'delayed' => $delayed, 'clientTsMs' => $clientTs,
                    ]);
                }
                return ['ok' => true, 'marker' => $m];
            }],
            ['PATCH', '/api/markers/:id', function (Req $r) use ($s) {
                $this->needUser($r);
                return ['ok' => true, 'marker' => $s->updateMarker($r->params['id'], $r->body)];
            }],
            ['DELETE', '/api/markers/:id', function (Req $r) use ($s) {
                $this->needUser($r);
                $s->deleteMarker($r->params['id']);
                return ['ok' => true];
            }],
            ['POST', '/api/undo', function (Req $r) use ($s) {
                $this->needUser($r);
                $a = $s->activeSession();
                if (!$a) {
                    throw new ApiError('no_active_session', 409);
                }
                $m = $s->undoLast($a['id']);
                return ['ok' => true, 'undone' => $m ? ['id' => $m['id'], 'name' => $m['name']] : null];
            }],

            // Instellingen: online alleen-lezen (wijzigen in config.php)
            ['GET', '/api/settings', function (Req $r) {
                $this->needAdmin($r);
                return ['ok' => true, 'settings' => $this->settingsView()];
            }],
            ['PATCH', '/api/settings', function () {
                throw new ApiError('read_only_online', 409);
            }],
            ['POST', '/api/settings/regenerate', function () {
                throw new ApiError('read_only_online', 409);
            }],
            ['POST', '/api/settings/password', function () {
                throw new ApiError('read_only_online', 409);
            }],

            // Sync
            ['GET', '/api/sync/status', function (Req $r) {
                $this->needUser($r);
                return ['ok' => true, 'sync' => $this->syncStatus()];
            }],
            ['POST', '/api/sync/now', function () {
                throw new ApiError('sync_disabled', 409);
            }],
            ['GET', '/api/sync/ping', function () {
                $this->needSync();
                return ['ok' => true, 'instance' => 'online', 'now' => now_ms()];
            }, 'sync'],
            ['POST', '/api/sync', function (Req $r) use ($s) {
                $this->needSync();
                $since = (int) ($r->body['since'] ?? 0);
                $changes = $r->body['changes'] ?? [];
                if (!is_array($changes)) {
                    throw new ApiError('bad_changes');
                }
                $res = $s->applyRemoteBatch($changes);
                $out = $s->changesSince($since);
                $pushed = [];
                foreach (['sessions', 'buttons', 'markers'] as $k) {
                    foreach (($changes[$k] ?? []) as $rec) {
                        $pushed[$k . ':' . ($rec['id'] ?? '') . ':' . ($rec['updated_at'] ?? '')] = true;
                    }
                }
                foreach (['sessions', 'buttons', 'markers'] as $k) {
                    // Niet terugsturen wat de client net zelf (ongewijzigd) gepusht heeft.
                    $out[$k] = array_values(array_filter($out[$k], fn ($x) => !isset($pushed[$k . ':' . $x['id'] . ':' . $x['updated_at']])));
                }
                $cursor = $out['maxSeq'];
                $more = $out['more'];
                unset($out['maxSeq'], $out['more']);
                return ['ok' => true, 'applied' => $res['applied'], 'skipped' => $res['skipped'], 'changes' => $out, 'cursor' => $cursor, 'more' => $more];
            }, 'sync'],
        ];
    }

    private function version(): string
    {
        $f = (string) $this->cfg['version_file'];
        $j = is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
        return is_array($j) && isset($j['version']) ? (string) $j['version'] : '0.0.0';
    }

    public function handle(string $method, string $path): void
    {
        $r = new Req();
        $r->t0 = now_ms();
        $r->method = $method;
        $r->path = $path;
        $r->query = $_GET;
        unset($r->query['__path']);
        $r->ip = (string) (getenv('BM_TEST_HOOKS') && !empty($_SERVER['HTTP_X_TEST_REMOTE']) ? $_SERVER['HTTP_X_TEST_REMOTE'] : ($_SERVER['REMOTE_ADDR'] ?? ''));
        $r->token = $_COOKIE[self::COOKIE] ?? null;
        try {
            $match = null;
            $pathMatched = false;
            foreach ($this->routes() as $rt) {
                $re = '#^' . preg_replace('#:(\w+)#', '(?P<$1>[^/]+)', $rt[1]) . '$#';
                if (!preg_match($re, $path, $m)) {
                    continue;
                }
                $pathMatched = true;
                if ($rt[0] !== $method) {
                    continue;
                }
                $match = $rt;
                foreach ($m as $k => $v) {
                    if (is_string($k)) {
                        $r->params[$k] = urldecode($v);
                    }
                }
                break;
            }
            if (!$match) {
                throw new ApiError($pathMatched ? 'method_not_allowed' : 'not_found', $pathMatched ? 405 : 404);
            }
            if (($match[3] ?? '') === 'companion' && !$this->rateOk('companion', $r->ip, 60, 30)) {
                throw new ApiError('rate_limited', 429);
            }
            if (in_array($method, ['POST', 'PATCH', 'PUT'], true)) {
                $raw = (string) file_get_contents('php://input', false, null, 0, 2 * 1024 * 1024);
                if ($raw !== '') {
                    $b = json_decode($raw, true);
                    if (!is_array($b)) {
                        throw new ApiError('bad_json');
                    }
                    $r->body = $b;
                }
            }
            $r->auth = $this->getAuth($r->token);
            $out = ($match[2])($r);
            if ($this->setCookie) {
                header('Set-Cookie: ' . $this->setCookie);
            }
            bm_json(200, $out);
        } catch (ApiError $e) {
            if ($this->setCookie) {
                header('Set-Cookie: ' . $this->setCookie);
            }
            bm_json($e->status, ['ok' => false, 'error' => $e->errCode]);
        } catch (Throwable $e) {
            error_log('[buzepol-markers] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
            bm_json(500, ['ok' => false, 'error' => 'server_error']);
        }
    }
}
