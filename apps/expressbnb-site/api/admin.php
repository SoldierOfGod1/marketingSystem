<?php
/**
 * The owner's desk: approve or decline submitted properties, and approve the
 * evidence that turns a host's claim into a verified one.
 *
 * Approving a property publishes it. Approving a claim stamps today's date
 * against that claim, and the site treats it as verified for 180 days — after
 * which it lapses back to "host states" until it is proven again.
 */
declare(strict_types=1);
require __DIR__ . '/config.php';

session_start();

// Helper so the owner can generate a password hash without a developer:
// open admin.php?hash=whateverYouWant and paste the result into config.php.
if (isset($_GET['hash'])) {
    header('Content-Type: text/plain; charset=utf-8');
    echo "Paste this whole line into config.php, between the quotes of ADMIN_HASH:\n\n";
    echo password_hash((string)$_GET['hash'], PASSWORD_DEFAULT), "\n";
    exit;
}

if (isset($_GET['logout'])) { session_destroy(); header('Location: admin.php'); exit; }

$error = '';
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['password'])) {
    // A deliberate pause: it makes guessing passwords slow without needing
    // anywhere to store failed attempts.
    usleep(400000);
    if (password_verify((string)$_POST['password'], ADMIN_HASH)) {
        session_regenerate_id(true);
        $_SESSION['ok'] = true;
        $_SESSION['token'] = bin2hex(random_bytes(16));
    } else {
        $error = 'That is not the password.';
    }
}

$authed = !empty($_SESSION['ok']);

// ---------------------------------------------------------------- actions

if ($authed && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['action'])) {
    if (!hash_equals($_SESSION['token'] ?? '', (string)($_POST['token'] ?? ''))) {
        http_response_code(400); exit('Stale form. Go back and reload admin.php.');
    }

    $pending = read_json('pending.json', []);
    $site    = read_json('../assets/data.json', null);
    if ($site === null) {   // data.json lives beside the site, not in /data
        $siteRaw = @file_get_contents(__DIR__ . '/../assets/data.json');
        $site    = $siteRaw ? json_decode($siteRaw, true) : null;
    }
    $id = clean($_POST['id'] ?? '', 80);

    if ($_POST['action'] === 'publish' && $site) {
        foreach ($pending as $i => $p) {
            if (($p['id'] ?? '') !== $id) continue;
            $p['photo'] = clean($_POST['photo'] ?? '', 300) ?: 'assets/img/hero.jpg';
            unset($p['_submitted']);
            $p['approvals'] = (object)[];
            $site['listings'][] = $p;
            array_splice($pending, $i, 1);
            file_put_contents(__DIR__ . '/../assets/data.json',
                json_encode($site, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX);
            write_json('pending.json', $pending);
            break;
        }
    }

    if ($_POST['action'] === 'decline') {
        $pending = array_values(array_filter($pending, fn($p) => ($p['id'] ?? '') !== $id));
        write_json('pending.json', $pending);
    }

    if ($_POST['action'] === 'verify' && $site) {
        $claim = clean($_POST['claim'] ?? '', 60);
        $on    = ($_POST['set'] ?? '') === 'yes';
        foreach ($site['listings'] as &$l) {
            if (($l['id'] ?? '') !== $id) continue;
            $ap = (array)($l['approvals'] ?? []);
            if ($on) { $ap[$claim] = date('Y-m-d'); } else { unset($ap[$claim]); }
            $l['approvals'] = $ap ?: (object)[];
            break;
        }
        unset($l);
        file_put_contents(__DIR__ . '/../assets/data.json',
            json_encode($site, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX);
    }

    header('Location: admin.php'); exit;
}

// ---------------------------------------------------------------- view

$siteRaw = @file_get_contents(__DIR__ . '/../assets/data.json');
$site    = $siteRaw ? json_decode($siteRaw, true) : ['listings' => []];
$pending = read_json('pending.json', []);
$enq     = read_json('enquiries.json', []);
$token   = $_SESSION['token'] ?? '';
$CLAIMS  = ['backup_power_kind' => 'Backup kind', 'backup_power_scope' => 'Backup covers',
            'fibre_down_mbps' => 'Fibre', 'router_on_backup' => 'Router on backup',
            'security_armed_response' => 'Armed response', 'security_electric_fence' => 'Electric fence',
            'security_gated' => 'Gated', 'security_secure_parking' => 'Secure parking'];
$h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
?><!doctype html>
<html lang="en-ZA"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Express BNB — owner's desk</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300..600;1,9..144,400&family=Poppins:wght@300;400;500&display=swap" rel="stylesheet">
<style>
:root{--ink:#101b2d;--paper:#faf8f5;--rule:#e2dbd1;--brass:#a8824e;--seal:#1f5d4c;--stated:#8a6a22}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:300 15px/1.6 Poppins,system-ui,sans-serif}
header{background:var(--ink);color:var(--paper);padding:20px 32px;display:flex;align-items:center;gap:24px}
header h1{font:400 22px Fraunces,Georgia,serif;margin:0;letter-spacing:-.02em}
header a{margin-left:auto;color:rgba(250,248,245,.7);font-size:12px;letter-spacing:.14em;text-transform:uppercase;text-decoration:none}
main{max-width:1060px;margin:0 auto;padding:36px 32px 96px}
h2{font:400 26px Fraunces,Georgia,serif;letter-spacing:-.02em;margin:48px 0 6px}
h2:first-child{margin-top:0}
.sub{color:#5d6a7d;font-size:13.5px;margin:0 0 20px}
.card{border:1px solid var(--rule);background:#fff;padding:20px;margin-bottom:14px}
.card h3{font:400 20px Fraunces,Georgia,serif;margin:0 0 4px;letter-spacing:-.02em}
.meta{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#8e99a8}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}
input[type=text],input[type=password]{font:inherit;padding:9px 12px;border:1px solid var(--rule);background:#fff;min-width:240px}
button{font:500 11px/1 Poppins,sans-serif;letter-spacing:.14em;text-transform:uppercase;padding:11px 18px;border:0;cursor:pointer;background:var(--ink);color:var(--paper)}
button.ghost{background:none;color:#5d6a7d;border:1px solid var(--rule)}
button.go{background:var(--seal)}
.claims{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;margin-top:14px}
.claim{display:flex;align-items:center;gap:8px;border:1px solid var(--rule);padding:9px 12px;font-size:13px}
.claim form{margin-left:auto}
.claim button{padding:6px 10px;font-size:9.5px}
.on{color:var(--seal);font-weight:500}.off{color:var(--stated)}
.none{color:#8e99a8;border:1px dashed var(--rule);padding:28px;text-align:center}
.warn{background:#fff8e8;border:1px solid #ffab53;padding:14px 18px;font-size:13.5px;margin-bottom:24px}
.login{max-width:380px;margin:80px auto;padding:32px;border:1px solid var(--rule);background:#fff}
.err{color:#b3261e;font-size:13px}
</style></head><body>

<?php if (!$authed): ?>
<main><form class="login" method="post">
  <h2 style="margin-top:0">Owner's desk</h2>
  <p class="sub">Sign in to review properties and approve evidence.</p>
  <p><input type="password" name="password" placeholder="Password" autofocus style="width:100%"></p>
  <?php if ($error): ?><p class="err"><?= $h($error) ?></p><?php endif; ?>
  <p><button type="submit">Sign in</button></p>
</form></main>
<?php else: ?>

<header><h1>Express<em style="color:#c2a06b;font-style:italic">BNB</em> — owner's desk</h1>
<a href="?logout=1">Sign out</a></header>

<main>
  <?php if (password_verify('changeme', ADMIN_HASH)): ?>
  <div class="warn"><strong>The password is still "changeme".</strong>
    Open <code>admin.php?hash=YourNewPassword</code>, copy the line it prints, and paste it
    into <code>config.php</code> as ADMIN_HASH. Anyone who finds this page can publish
    listings until you do.</div>
  <?php endif; ?>

  <h2>Waiting for you</h2>
  <p class="sub">Submitted by hosts. Nothing here is on the site yet.</p>
  <?php if (!$pending): ?><div class="none">Nothing waiting.</div><?php endif; ?>
  <?php foreach ($pending as $p): ?>
    <div class="card">
      <span class="meta"><?= $h($p['suburb'] ?? '') ?> · <?= $h($p['province'] ?? '') ?></span>
      <h3><?= $h($p['name'] ?? '') ?></h3>
      <p style="margin:6px 0"><?= $h($p['blurb'] ?? '') ?></p>
      <p class="meta">Sleeps <?= (int)($p['maxGuests'] ?? 0) ?> ·
         R<?= number_format(((int)($p['baseRateCents'] ?? 0)) / 100, 0, '.', ' ') ?> a night ·
         <?= $h($p['host']['name'] ?? '') ?> &lt;<?= $h($p['_submitted']['email'] ?? '') ?>&gt;</p>
      <form method="post" class="row">
        <input type="hidden" name="token" value="<?= $h($token) ?>">
        <input type="hidden" name="id" value="<?= $h($p['id'] ?? '') ?>">
        <input type="text" name="photo" placeholder="Photo path, e.g. assets/img/hero.jpg">
        <button class="go" name="action" value="publish" type="submit">Publish</button>
        <button class="ghost" name="action" value="decline" type="submit"
          onclick="return confirm('Decline and delete this submission?')">Decline</button>
      </form>
    </div>
  <?php endforeach; ?>

  <h2>On the site</h2>
  <p class="sub">Tick a claim once you have seen evidence for it. It stays verified for 180 days, then lapses.</p>
  <?php foreach ($site['listings'] as $l): $ap = (array)($l['approvals'] ?? []); ?>
    <div class="card">
      <span class="meta"><?= $h($l['suburb'] ?? '') ?></span>
      <h3><?= $h($l['name'] ?? '') ?></h3>
      <div class="claims">
      <?php foreach ($CLAIMS as $key => $label):
            $stated = ($l['claims'][$key] ?? null) !== null;
            $on = isset($ap[$key]); ?>
        <div class="claim">
          <span class="<?= $on ? 'on' : ($stated ? 'off' : '') ?>"><?= $h($label) ?></span>
          <?php if (!$stated): ?><span class="meta">not claimed</span>
          <?php else: ?>
            <form method="post">
              <input type="hidden" name="token" value="<?= $h($token) ?>">
              <input type="hidden" name="id" value="<?= $h($l['id'] ?? '') ?>">
              <input type="hidden" name="claim" value="<?= $h($key) ?>">
              <input type="hidden" name="set" value="<?= $on ? 'no' : 'yes' ?>">
              <button class="<?= $on ? 'ghost' : 'go' ?>" name="action" value="verify" type="submit">
                <?= $on ? 'Un-verify' : 'Verify' ?></button>
            </form>
          <?php endif; ?>
        </div>
      <?php endforeach; ?>
      </div>
    </div>
  <?php endforeach; ?>

  <h2>Enquiries</h2>
  <p class="sub">Kept here as well as emailed, so a mail failure never loses one.</p>
  <?php if (!$enq): ?><div class="none">No enquiries yet.</div><?php endif; ?>
  <?php foreach (array_slice($enq, 0, 25) as $e): ?>
    <div class="card">
      <span class="meta"><?= $h(date('j M Y, H:i', strtotime($e['at'] ?? 'now'))) ?></span>
      <h3><?= $h($e['subject'] ?? '') ?></h3>
      <p class="meta"><?= $h($e['name'] ?? '') ?> &lt;<?= $h($e['email'] ?? '') ?>&gt;</p>
      <p style="margin:8px 0 0;white-space:pre-wrap"><?= $h($e['message'] ?? '') ?></p>
    </div>
  <?php endforeach; ?>
</main>
<?php endif; ?>
</body></html>
