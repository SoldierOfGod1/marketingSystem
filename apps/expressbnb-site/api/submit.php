<?php
/**
 * A host submits a property. It lands in the pending queue; nothing a host
 * types appears on the site until it is approved in admin.php.
 *
 * Claims are stored exactly as the host states them, and they arrive on the
 * site as CLAIMED, never verified. Verification is a separate decision made
 * against evidence, which is the entire point of the product — a host must
 * not be able to award themselves a badge by filling in a form.
 */
declare(strict_types=1);
require __DIR__ . '/config.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    json_out(['ok' => false, 'error' => 'Use POST.'], 405);
}
if (clean($_POST['website'] ?? '') !== '') {
    json_out(['ok' => true, 'id' => 'ignored']);
}

$KINDS  = ['none', 'inverter', 'solar', 'generator'];
$SCOPES = ['none', 'essentials', 'whole_property'];

$name    = clean($_POST['name'] ?? '', 120);
$suburb  = clean($_POST['suburb'] ?? '', 80);
$prov    = clean($_POST['province'] ?? '', 80);
$blurb   = clean($_POST['blurb'] ?? '', 600);
$host    = clean($_POST['host'] ?? '', 80);
$email   = clean($_POST['email'] ?? '', 200);
$phone   = clean($_POST['phone'] ?? '', 40);

$int = function ($key, $min, $max) {
    $v = filter_input(INPUT_POST, $key, FILTER_VALIDATE_INT);
    return ($v === false || $v === null || $v < $min || $v > $max) ? null : $v;
};

$guests    = $int('guests', 1, 30);
$bedrooms  = $int('bedrooms', 0, 20);
$bathrooms = $int('bathrooms', 1, 20);
$rateRand  = $int('rate', 50, 500000);     // rands per night
$cleanRand = $int('cleaning', 0, 100000);

$problems = [];
if ($name === '')                               $problems[] = 'the property name';
if ($suburb === '')                             $problems[] = 'the suburb';
if (mb_strlen($blurb) < 20)                     $problems[] = 'a sentence or two describing it';
if ($host === '')                               $problems[] = 'your name';
if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $problems[] = 'a working email address';
if ($guests === null)                           $problems[] = 'how many guests it sleeps';
if ($rateRand === null)                         $problems[] = 'a nightly rate in rands';
if ($problems) {
    json_out(['ok' => false, 'error' => 'Please give ' . implode(', ', $problems) . '.'], 422);
}

// Throttle only once the submission is worth storing - see contact.php.
if (throttled('submit')) {
    json_out(['ok' => false, 'error' => 'That has been received. Give it a moment before sending another.'], 429);
}

$kind  = in_array($_POST['backup_power_kind'] ?? '', $KINDS, true) ? $_POST['backup_power_kind'] : null;
$scope = in_array($_POST['backup_power_scope'] ?? '', $SCOPES, true) ? $_POST['backup_power_scope'] : null;
$hours = $int('backup_power_hours', 1, 48);
$fibre = $int('fibre_down_mbps', 1, 10000);

$yesNoNull = function ($key) {
    $v = $_POST[$key] ?? '';
    if ($v === 'yes') return true;
    if ($v === 'no')  return false;
    return null;   // not stated, which is NOT the same as "no"
};

// The same coherence rule the database enforces: a place with no backup power
// cannot also claim that backup power covers the house.
if ($kind === 'none' && ($scope === 'essentials' || $scope === 'whole_property')) {
    json_out(['ok' => false, 'error' =>
        'You have said there is no backup power, but also that backup power covers part or all of the property. Please correct whichever is wrong.'], 422);
}

$slug = strtolower(preg_replace('/[^a-z0-9]+/i', '-', $suburb . '-' . $name));
$slug = trim(preg_replace('/-+/', '-', $slug), '-');
$id   = substr($slug, 0, 48) . '-' . substr(bin2hex(random_bytes(4)), 0, 6);

$listing = [
    'id'        => $id,
    'name'      => $name,
    'suburb'    => $suburb,
    'province'  => $prov !== '' ? $prov : 'South Africa',
    'maxGuests' => $guests,
    'bedrooms'  => $bedrooms ?? 1,
    'bathrooms' => $bathrooms ?? 1,
    'kind'      => clean($_POST['kind'] ?? 'Whole place', 60),
    'baseRateCents'     => $rateRand * 100,
    'cleaningFeeCents'  => ($cleanRand ?? 0) * 100,
    'blurb'     => $blurb,
    'photo'     => '',                       // set by the owner on approval
    'claims'    => [
        'backup_power_kind'       => $kind,
        'backup_power_scope'      => $scope,
        'backup_power_hours'      => $hours,
        'fibre_down_mbps'         => $fibre,
        'router_on_backup'        => $yesNoNull('router_on_backup'),
        'security_armed_response' => $yesNoNull('security_armed_response'),
        'security_electric_fence' => $yesNoNull('security_electric_fence'),
        'security_gated'          => $yesNoNull('security_gated'),
        'security_secure_parking' => $yesNoNull('security_secure_parking'),
    ],
    // Deliberately empty. Nothing a host types can make a claim verified;
    // that only happens in admin.php, against evidence.
    'approvals' => new stdClass(),
    'goodToKnow' => array_values(array_filter(array_map(
        fn($n) => clean($n, 240), explode("\n", (string)($_POST['notes'] ?? ''))
    ))),
    'getting'   => [],
    'host'      => ['name' => $host, 'since' => date('Y'), 'responds' => 'within a day'],
    '_submitted' => ['at' => date('c'), 'email' => $email, 'phone' => $phone,
                     'ip' => $_SERVER['REMOTE_ADDR'] ?? ''],
];

$pending = read_json('pending.json', []);
array_unshift($pending, $listing);
if (!write_json('pending.json', array_slice($pending, 0, 300))) {
    json_out(['ok' => false, 'error' => 'We could not save that. Please phone +27 50 216-1423 or send us a WhatsApp.'], 500);
}

notify(
    'New property submitted: ' . $name,
    "{$host} <{$email}> has submitted a property for review.\n\n" .
    "{$name}\n{$suburb}, {$listing['province']}\n" .
    "Sleeps {$guests} · R{$rateRand} a night\n\n{$blurb}\n\n" .
    "It is in the pending queue and is NOT on the site yet.\nApprove or decline it in admin.php.\n",
    $email
);

json_out(['ok' => true, 'id' => $id, 'message' =>
    'Thank you. We have your property and will look at it within a day or two. ' .
    'It does not appear on the site until we have, and the load-shedding claims show as ' .
    'stated-by-you until you send us evidence and we approve it.']);
