<?php
/**
 * Settings for the ExpressBNB preview back end.
 *
 * Everything you are likely to want to change lives here. Edit this file in
 * cPanel's File Manager; nothing else needs touching.
 */

// Where contact-form messages and new listing alerts are sent.
const NOTIFY_TO       = 'info@expressbnb.co.za';
const NOTIFY_CC       = 'support@expressbnb.co.za';

// The From address. IMPORTANT: this must be an address ON your own domain, or
// most mail servers will treat the message as forged and bin it. Do not put a
// guest's gmail address here — their address goes in Reply-To instead.
const MAIL_FROM       = 'website@expressbnb.co.za';
const MAIL_FROM_NAME  = 'Express BNB website';

/**
 * Admin password for admin.php.
 *
 * This is a HASH, not the password, and this file is the TEMPLATE. Copy it
 * to config.php, which git ignores, and put your own hash in there.
 *
 * To make one, open admin.php?hash=yourNewPassword in your browser, copy
 * what it prints, and paste it between the quotes below.
 *
 * A real hash never belongs in version control. Anyone who can read the
 * repository can then attack it offline at their leisure.
 */
const ADMIN_HASH = 'PUT-YOUR-OWN-HASH-HERE';

// Simple flood protection: one submission per IP per this many seconds.
const THROTTLE_SECONDS = 20;

// Where the data files live, relative to this folder.
const DATA_DIR = __DIR__ . '/data';

// ---------------------------------------------------------------------------

function data_path(string $name): string {
    return DATA_DIR . '/' . $name;
}

/** Read a JSON file, returning $fallback if it is missing or unreadable. */
function read_json(string $name, $fallback = []) {
    $path = data_path($name);
    if (!is_file($path)) return $fallback;
    $raw = file_get_contents($path);
    if ($raw === false || $raw === '') return $fallback;
    $out = json_decode($raw, true);
    return is_array($out) ? $out : $fallback;
}

/**
 * Write a JSON file atomically, under an exclusive lock.
 *
 * Two hosts submitting at the same instant is rare but it does happen, and a
 * half-written JSON file takes the whole site down rather than losing one
 * record. Write to a temp file, then rename — rename is atomic on the same
 * filesystem, so a reader sees either the old file or the new one.
 */
function write_json(string $name, array $value): bool {
    if (!is_dir(DATA_DIR)) @mkdir(DATA_DIR, 0755, true);
    $path = data_path($name);
    $tmp  = $path . '.' . getmypid() . '.tmp';
    $json = json_encode($value, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) return false;
    if (file_put_contents($tmp, $json, LOCK_EX) === false) return false;
    return rename($tmp, $path);
}

/** Trim, strip control characters, and cap length. Everything from a form goes through this. */
function clean(?string $v, int $max = 400): string {
    $v = trim((string)$v);
    $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $v);
    return mb_substr($v, 0, $max);
}

/** Refuse a second submission from the same address too soon after the first. */
function throttled(string $bucket): bool {
    $marks = read_json('throttle.json', []);
    $ip    = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $key   = $bucket . '|' . $ip;
    $now   = time();

    foreach ($marks as $k => $t) {
        if ($t < $now - 3600) unset($marks[$k]);   // keep the file from growing for ever
    }
    $recent = isset($marks[$key]) && $marks[$key] > $now - THROTTLE_SECONDS;
    $marks[$key] = $now;
    write_json('throttle.json', $marks);
    return $recent;
}

/** Send mail, with the sender on our own domain and the human in Reply-To. */
function notify(string $subject, string $body, string $replyTo = ''): bool {
    $headers = [
        'From: ' . MAIL_FROM_NAME . ' <' . MAIL_FROM . '>',
        'Cc: ' . NOTIFY_CC,
        'Content-Type: text/plain; charset=UTF-8',
        'X-Mailer: PHP/' . phpversion(),
    ];
    if ($replyTo !== '' && filter_var($replyTo, FILTER_VALIDATE_EMAIL)) {
        $headers[] = 'Reply-To: ' . $replyTo;
    }
    return @mail(NOTIFY_TO, '=?UTF-8?B?' . base64_encode($subject) . '?=', $body, implode("\r\n", $headers));
}

function json_out(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload);
    exit;
}
