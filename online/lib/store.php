<?php
// SQLite-opslag (PDO) — spiegelt local/lib/store.js. Houd de regels (LWW, seq, tombstones) identiek.
declare(strict_types=1);

final class ApiError extends Exception
{
    public string $errCode;
    public int $status;

    public function __construct(string $code, int $status = 400)
    {
        parent::__construct($code);
        $this->errCode = $code;
        $this->status = $status;
    }
}

function now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

function uuid4(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    $h = bin2hex($b);
    return substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-' . substr($h, 12, 4) . '-' . substr($h, 16, 4) . '-' . substr($h, 20, 12);
}

function random_token(int $bytes = 24): string
{
    return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
}

final class Store
{
    public const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
    public const COLORS = ['green', 'red', 'purple', 'orange', 'yellow', 'white', 'blue', 'cyan'];
    public const FIELDS = [
        'sessions' => ['id', 'name', 'date', 'fps', 'drop_frame', 'offset_ms', 'clip_start_tc', 'clip_filename', 'clip_path', 'clip_duration_tc', 'status', 'origin', 'created_at', 'updated_at', 'deleted'],
        'buttons' => ['id', 'name', 'color', 'default_note', 'sort_order', 'active', 'created_at', 'updated_at', 'deleted'],
        'markers' => ['id', 'session_id', 'ts_ms', 'button_id', 'name', 'color', 'note', 'source', 'delayed', 'client_ts_ms', 'created_at', 'updated_at', 'deleted'],
    ];
    private const INT = ['drop_frame', 'offset_ms', 'created_at', 'updated_at', 'deleted', 'sort_order', 'active', 'ts_ms', 'delayed'];
    private const TC_RE = '/^\d{2}[:;.]\d{2}[:;.]\d{2}[:;.]\d{2}$/';

    public PDO $db;
    private string $origin;

    public function __construct(string $file, string $origin = 'online')
    {
        $this->origin = $origin;
        $this->db = new PDO('sqlite:' . $file, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $this->db->exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
        // Migratie voor oudere databases: kolom clip_path toevoegen als die ontbreekt.
        $cols = array_column($this->db->query('PRAGMA table_info(sessions)')->fetchAll(), 'name');
        if ($cols && !in_array('clip_path', $cols, true)) {
            $this->db->exec("ALTER TABLE sessions ADD COLUMN clip_path TEXT NOT NULL DEFAULT ''");
        }
        $this->db->exec((string) file_get_contents(__DIR__ . '/schema.sql'));
    }

    // ---------- helpers ----------
    private function q(string $sql, array $args = []): PDOStatement
    {
        $st = $this->db->prepare($sql);
        $st->execute($args);
        return $st;
    }

    private bool $inTx = false;

    // Herbruikbare transactie (BEGIN IMMEDIATE = schrijfslot). Geneste aanroepen lopen mee in de buitenste.
    public function tx(callable $fn)
    {
        if ($this->inTx) {
            return $fn();
        }
        $this->db->exec('BEGIN IMMEDIATE');
        $this->inTx = true;
        try {
            $r = $fn();
            $this->db->exec('COMMIT');
            return $r;
        } catch (Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        } finally {
            $this->inTx = false;
        }
    }

    public function getKv(string $key): ?string
    {
        $v = $this->q('SELECT value FROM kv WHERE key = ?', [$key])->fetchColumn();
        return $v === false || $v === null ? null : (string) $v;
    }

    public function setKv(string $key, $value): void
    {
        $this->q('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [$key, $value === null ? null : (string) $value]);
    }

    private function nextSeq(): int
    {
        $n = (int) ($this->getKv('seq') ?? 0) + 1;
        $this->setKv('seq', $n);
        return $n;
    }

    private static function typed(string $kind, array $row): array
    {
        $out = [];
        foreach (self::FIELDS[$kind] as $k) {
            $v = $row[$k] ?? null;
            if ($k === 'client_ts_ms') {
                $out[$k] = $v === null || $v === '' ? null : (int) $v;
            } elseif ($k === 'fps') {
                $out[$k] = (float) $v;
            } elseif (in_array($k, self::INT, true)) {
                $out[$k] = (int) $v;
            } else {
                $out[$k] = $v === null ? '' : (string) $v;
            }
        }
        if (isset($row['marker_count'])) {
            $out['marker_count'] = (int) $row['marker_count'];
        }
        return $out;
    }

    public static function normalize(string $kind, array $rec): array
    {
        if (!isset(self::FIELDS[$kind])) {
            throw new ApiError('bad_kind');
        }
        $out = self::typed($kind, $rec);
        if ($out['id'] === '') {
            throw new ApiError('bad_id');
        }
        return $out;
    }

    private static function str($v): string
    {
        if ($v === null) {
            return '';
        }
        if (is_float($v)) {
            // JS String(): 25 -> "25", 29.97 -> "29.97"
            return floor($v) == $v && abs($v) < 1e15 ? (string) (int) $v : (string) $v;
        }
        return (string) $v;
    }

    public static function canon(string $kind, array $rec): string
    {
        $parts = [];
        foreach (self::FIELDS[$kind] as $k) {
            $parts[] = self::str($rec[$k] ?? null);
        }
        return implode("\x01", $parts);
    }

    private function get(string $kind, string $id): ?array
    {
        $r = $this->q("SELECT * FROM {$kind} WHERE id = ?", [$id])->fetch();
        return $r ? $r : null;
    }

    private function write(string $kind, array $rec, bool $dirty): array
    {
        // seq lezen + ophogen + insert moet atomair zijn: meerdere PHP-processen schrijven tegelijk.
        return $this->tx(fn () => $this->writeLocked($kind, $rec, $dirty));
    }

    private function writeLocked(string $kind, array $rec, bool $dirty): array
    {
        $f = self::FIELDS[$kind];
        $cols = array_merge($f, ['seq', 'dirty']);
        $vals = [];
        foreach ($f as $k) {
            $vals[] = $rec[$k];
        }
        $vals[] = $this->nextSeq();
        $vals[] = $dirty ? 1 : 0;
        $this->q("INSERT OR REPLACE INTO {$kind}(" . implode(',', $cols) . ') VALUES(' . implode(',', array_fill(0, count($cols), '?')) . ')', $vals);
        return self::typed($kind, $this->get($kind, $rec['id']));
    }

    private function touch(string $kind, string $id, array $patch, array $allowed): array
    {
        $cur = $this->get($kind, $id);
        if (!$cur || (int) $cur['deleted']) {
            throw new ApiError('not_found', 404);
        }
        $next = $cur;
        foreach ($allowed as $k) {
            if (array_key_exists($k, $patch)) {
                $next[$k] = $patch[$k];
            }
        }
        $rec = self::normalize($kind, $next);
        $rec['updated_at'] = max(now_ms(), (int) $cur['updated_at'] + 1);
        return $rec;
    }

    private static function validateColor($c): void
    {
        if (!in_array($c, self::COLORS, true)) {
            throw new ApiError('bad_color');
        }
    }

    private static function validateSession(array $s): void
    {
        $ok = false;
        foreach (self::FPS as $f) {
            if (abs($f - (float) $s['fps']) < 1e-9) {
                $ok = true;
            }
        }
        if (!$ok) {
            throw new ApiError('bad_fps');
        }
        if ($s['drop_frame'] && !in_array((float) $s['fps'], [29.97, 59.94], true)) {
            throw new ApiError('bad_drop_frame');
        }
        foreach (['clip_start_tc', 'clip_duration_tc'] as $k) {
            if ($s[$k] !== '' && !preg_match(self::TC_RE, $s[$k])) {
                throw new ApiError('bad_tc');
            }
        }
        if (!in_array($s['status'], ['active', 'closed'], true)) {
            throw new ApiError('bad_status');
        }
        if (mb_strlen($s['name']) > 200) {
            throw new ApiError('too_long');
        }
    }

    // ---------- knoppen ----------
    public function createButton(array $b): array
    {
        $color = $b['color'] ?? null;
        self::validateColor($color);
        $ids = array_flip($this->q('SELECT id FROM buttons')->fetchAll(PDO::FETCH_COLUMN));
        $alpha = 'abcdefghijklmnopqrstuvwxyz0123456789';
        do {
            $id = '';
            for ($i = 0; $i < 4; $i++) {
                $id .= $alpha[random_int(0, 35)];
            }
        } while (isset($ids[$id]));
        $max = (int) $this->q('SELECT COALESCE(MAX(sort_order), -1) FROM buttons WHERE deleted = 0')->fetchColumn();
        $now = now_ms();
        $rec = self::normalize('buttons', [
            'id' => $id, 'name' => mb_substr((string) ($b['name'] ?? 'Marker'), 0, 60), 'color' => $color,
            'default_note' => (string) ($b['default_note'] ?? ''), 'sort_order' => $max + 1, 'active' => $b['active'] ?? 1,
            'created_at' => $now, 'updated_at' => $now, 'deleted' => 0,
        ]);
        return $this->write('buttons', $rec, true);
    }

    public function listButtons(bool $includeInactive = false): array
    {
        $rows = $this->q('SELECT * FROM buttons WHERE deleted = 0 ' . ($includeInactive ? '' : 'AND active = 1') . ' ORDER BY sort_order, created_at, id')->fetchAll();
        return array_map(fn ($r) => self::typed('buttons', $r), $rows);
    }

    public function getButton(string $id): ?array
    {
        $b = $this->get('buttons', $id);
        return $b && !(int) $b['deleted'] ? self::typed('buttons', $b) : null;
    }

    public function updateButton(string $id, array $patch): array
    {
        if (array_key_exists('color', $patch)) {
            self::validateColor($patch['color']);
        }
        $rec = $this->touch('buttons', $id, $patch, ['name', 'color', 'default_note', 'active', 'sort_order']);
        $rec['name'] = mb_substr($rec['name'], 0, 60);
        return $this->write('buttons', $rec, true);
    }

    public function reorderButtons(array $ids): array
    {
        return $this->tx(function () use ($ids) {
            $all = array_map(fn ($b) => $b['id'], $this->listButtons(true));
            $order = array_merge($ids, array_values(array_diff($all, $ids)));
            foreach ($order as $i => $id) {
                $cur = $this->get('buttons', (string) $id);
                if ($cur && !(int) $cur['deleted'] && (int) $cur['sort_order'] !== $i) {
                    $this->updateButton((string) $id, ['sort_order' => $i]);
                }
            }
            return $this->listButtons(true);
        });
    }

    public function deleteButton(string $id): array
    {
        $rec = $this->touch('buttons', $id, [], []);
        $rec['deleted'] = 1;
        return $this->write('buttons', $rec, true);
    }

    // ---------- sessies ----------
    private const SESSION_EDIT = ['name', 'date', 'fps', 'drop_frame', 'offset_ms', 'clip_start_tc', 'clip_filename', 'clip_path', 'clip_duration_tc', 'status'];

    public function createSession(array $fields): array
    {
        $now = now_ms();
        $base = [
            'id' => uuid4(), 'name' => '', 'date' => date('Y-m-d'), 'fps' => 25, 'drop_frame' => 0, 'offset_ms' => 0,
            'clip_start_tc' => '', 'clip_filename' => '', 'clip_path' => '', 'clip_duration_tc' => '', 'status' => 'closed', 'origin' => $this->origin,
            'created_at' => $now, 'updated_at' => $now, 'deleted' => 0,
        ];
        foreach (self::SESSION_EDIT as $k) {
            if (array_key_exists($k, $fields) && $fields[$k] !== null) {
                $base[$k] = $fields[$k];
            }
        }
        $rec = self::normalize('sessions', $base);
        if ($rec['name'] === '') {
            $rec['name'] = 'Sessie ' . $rec['date'];
        }
        self::validateSession($rec);
        return $this->write('sessions', $rec, true);
    }

    public function updateSession(string $id, array $patch): array
    {
        $rec = $this->touch('sessions', $id, $patch, self::SESSION_EDIT);
        self::validateSession($rec);
        $out = $this->write('sessions', $rec, true);
        if (($patch['status'] ?? null) === 'closed' && $this->getKv('active_session_id') === $id) {
            $this->setKv('active_session_id', null);
        }
        return $out;
    }

    public function deleteSession(string $id): array
    {
        $rec = $this->touch('sessions', $id, [], []);
        $rec['deleted'] = 1;
        $rec['status'] = 'closed';
        if ($this->getKv('active_session_id') === $id) {
            $this->setKv('active_session_id', null);
        }
        return $this->write('sessions', $rec, true);
    }

    public function getSession(string $id): ?array
    {
        $s = $this->get('sessions', $id);
        return $s && !(int) $s['deleted'] ? self::typed('sessions', $s) : null;
    }

    public function listSessions(): array
    {
        $rows = $this->q('SELECT s.*, (SELECT COUNT(*) FROM markers m WHERE m.session_id = s.id AND m.deleted = 0) AS marker_count FROM sessions s WHERE s.deleted = 0 ORDER BY s.created_at DESC')->fetchAll();
        return array_map(fn ($r) => self::typed('sessions', $r), $rows);
    }

    public function activeSession(): ?array
    {
        $id = $this->getKv('active_session_id');
        if (!$id) {
            return null;
        }
        // Alleen de instance-lokale pointer telt (zie local/lib/store.js).
        return $this->getSession($id);
    }

    public function activateSession(string $id): array
    {
        return $this->tx(function () use ($id) {
            $cur = $this->activeSession();
            if ($cur && $cur['id'] !== $id) {
                $this->updateSession($cur['id'], ['status' => 'closed']);
            }
            $s = $this->updateSession($id, ['status' => 'active']);
            $this->setKv('active_session_id', $id);
            return $s;
        });
    }

    public function startSession(array $fields): array
    {
        return $this->tx(function () use ($fields) {
            $cur = $this->activeSession();
            if ($cur) {
                $this->updateSession($cur['id'], ['status' => 'closed']);
            }
            $s = $this->createSession(array_merge($fields, ['status' => 'active']));
            $this->setKv('active_session_id', $s['id']);
            return $s;
        });
    }

    public function stopSession(): ?array
    {
        $cur = $this->activeSession();
        return $cur ? $this->updateSession($cur['id'], ['status' => 'closed']) : null;
    }

    // ---------- markers ----------
    public function addMarker(array $m): array
    {
        if (!$this->getSession((string) $m['sessionId'])) {
            throw new ApiError('no_session', 404);
        }
        $color = $m['color'] ?? 'blue';
        self::validateColor($color);
        $now = now_ms();
        $rec = self::normalize('markers', [
            'id' => uuid4(), 'session_id' => $m['sessionId'], 'ts_ms' => $m['tsMs'] ?? $now, 'button_id' => $m['buttonId'] ?? '',
            'name' => mb_substr((string) ($m['name'] ?? ''), 0, 120), 'color' => $color, 'note' => mb_substr((string) ($m['note'] ?? ''), 0, 2000),
            'source' => mb_substr((string) ($m['source'] ?? ''), 0, 60), 'delayed' => !empty($m['delayed']) ? 1 : 0,
            'client_ts_ms' => $m['clientTsMs'] ?? null, 'created_at' => $now, 'updated_at' => $now, 'deleted' => 0,
        ]);
        return $this->write('markers', $rec, true);
    }

    public function placeFromButton(string $buttonId, array $o = []): array
    {
        $ts = $o['tsMs'] ?? now_ms();
        $b = $this->get('buttons', $buttonId);
        if (!$b || (int) $b['deleted']) {
            throw new ApiError('unknown_button', 404);
        }
        if (!(int) $b['active']) {
            throw new ApiError('inactive_button', 409);
        }
        $s = !empty($o['sessionId']) ? $this->getSession((string) $o['sessionId']) : $this->activeSession();
        if (!$s) {
            throw new ApiError('no_active_session', 409);
        }
        return $this->addMarker([
            'sessionId' => $s['id'], 'buttonId' => $b['id'], 'name' => $b['name'], 'color' => $b['color'],
            'note' => $o['note'] ?? $b['default_note'], 'source' => $o['source'] ?? '', 'tsMs' => $ts,
            'delayed' => $o['delayed'] ?? 0, 'clientTsMs' => $o['clientTsMs'] ?? null,
        ]);
    }

    public function listMarkers(string $sessionId, bool $includeDeleted = false): array
    {
        $rows = $this->q('SELECT * FROM markers WHERE session_id = ? ' . ($includeDeleted ? '' : 'AND deleted = 0') . ' ORDER BY ts_ms, rowid', [$sessionId])->fetchAll();
        return array_map(fn ($r) => self::typed('markers', $r), $rows);
    }

    public function updateMarker(string $id, array $patch): array
    {
        if (array_key_exists('color', $patch)) {
            self::validateColor($patch['color']);
        }
        return $this->write('markers', $this->touch('markers', $id, $patch, ['name', 'note', 'color', 'ts_ms']), true);
    }

    public function deleteMarker(string $id): array
    {
        $rec = $this->touch('markers', $id, [], []);
        $rec['deleted'] = 1;
        return $this->write('markers', $rec, true);
    }

    public function undoLast(string $sessionId): ?array
    {
        $id = $this->q('SELECT id FROM markers WHERE session_id = ? AND deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1', [$sessionId])->fetchColumn();
        return $id ? $this->deleteMarker((string) $id) : null;
    }

    public function lastMarker(string $sessionId): ?array
    {
        $r = $this->q('SELECT * FROM markers WHERE session_id = ? AND deleted = 0 ORDER BY ts_ms DESC, rowid DESC LIMIT 1', [$sessionId])->fetch();
        return $r ? self::typed('markers', $r) : null;
    }

    public function markerCount(string $sessionId): int
    {
        return (int) $this->q('SELECT COUNT(*) FROM markers WHERE session_id = ? AND deleted = 0', [$sessionId])->fetchColumn();
    }

    // ---------- sync ----------
    // Zie local/lib/store.js page(): cursor nooit voorbij een afgekapte soort laten springen.
    public function changesSince(int $since, int $limit = 2000): array
    {
        $rows = [];
        $cap = PHP_INT_MAX;
        $more = false;
        foreach (array_keys(self::FIELDS) as $k) {
            $rows[$k] = $this->q("SELECT * FROM {$k} WHERE seq > ? ORDER BY seq LIMIT ?", [$since, $limit])->fetchAll();
            if (count($rows[$k]) >= $limit) {
                $cap = min($cap, (int) end($rows[$k])['seq']);
                $more = true;
            }
        }
        $out = ['maxSeq' => $since, 'more' => $more];
        foreach (array_keys(self::FIELDS) as $k) {
            $keep = array_values(array_filter($rows[$k], fn ($r) => (int) $r['seq'] <= $cap));
            foreach ($keep as $r) {
                $out['maxSeq'] = max($out['maxSeq'], (int) $r['seq']);
            }
            $out[$k] = array_map(fn ($r) => self::typed($k, $r), $keep);
        }
        return $out;
    }

    public function currentSeq(): int
    {
        return (int) ($this->getKv('seq') ?? 0);
    }

    public function applyRemote(string $kind, array $raw): string
    {
        $rec = self::normalize($kind, $raw);
        if ($kind === 'sessions') {
            self::validateSession($rec);
        } else {
            self::validateColor($rec['color']);
        }
        $cur = $this->get($kind, $rec['id']);
        if ($cur) {
            $curT = self::typed($kind, $cur);
            if ($rec['updated_at'] < $curT['updated_at']) {
                return 'skipped';
            }
            if ($rec['updated_at'] === $curT['updated_at'] && strcmp(self::canon($kind, $rec), self::canon($kind, $curT)) <= 0) {
                return 'skipped';
            }
        }
        $this->write($kind, $rec, false);
        return 'applied';
    }

    public function applyRemoteBatch(array $changes): array
    {
        return $this->tx(function () use ($changes) {
            $res = ['applied' => 0, 'skipped' => 0];
            foreach (array_keys(self::FIELDS) as $k) {
                foreach (($changes[$k] ?? []) as $r) {
                    if (!is_array($r)) {
                        throw new ApiError('bad_record');
                    }
                    $res[$this->applyRemote($k, $r)]++;
                }
            }
            return $res;
        });
    }
}
