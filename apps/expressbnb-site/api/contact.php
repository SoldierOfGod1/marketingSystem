<?php
/**
 * Contact form handler. Posts here from the contact form on the site; emails
 * the message to the addresses in config.php and keeps a copy on disk so a
 * mail failure never loses an enquiry.
 */
declare(strict_types=1);
require __DIR__ . '/config.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    json_out(['ok' => false, 'error' => 'Use POST.'], 405);
}

// Honeypot. A real person never fills this in because it is hidden; most
// spam bots fill in every field they find. Answer 200 so the bot believes
// it succeeded and does not retry.
if (clean($_POST['website'] ?? '') !== '') {
    json_out(['ok' => true]);
}

$name    = clean($_POST['name'] ?? '', 120);
$email   = clean($_POST['email'] ?? '', 200);
$subject = clean($_POST['subject'] ?? '', 160);
$message = clean($_POST['message'] ?? '', 4000);

$problems = [];
if ($name === '')                                        $problems[] = 'your name';
if (!filter_var($email, FILTER_VALIDATE_EMAIL))          $problems[] = 'a working email address';
if (mb_strlen($message) < 10)                            $problems[] = 'a message (at least a sentence)';

if ($problems) {
    json_out(['ok' => false, 'error' => 'Please give ' . implode(', ', $problems) . '.'], 422);
}

// Throttle AFTER validating. Checking a form is cheap; what needs protecting
// is the mail send and the disk write. Throttling first means a visitor who
// mistypes their address is told to wait rather than told about the typo.
if (throttled('contact')) {
    json_out(['ok' => false, 'error' => 'You have just sent a message. Give it a moment before sending another.'], 429);
}

if ($subject === '') $subject = 'Website enquiry';

$when = date('D j M Y, H:i');
$body = <<<TXT
A message from the ExpressBNB website.

From    : {$name} <{$email}>
Subject : {$subject}
Sent    : {$when}

{$message}

--
Reply to this email and it goes straight back to {$name}.
TXT;

// Keep the enquiry regardless of whether the mail server plays along. On
// shared hosting mail() fails silently more often than anyone admits, and a
// lost enquiry is a lost booking.
$log = read_json('enquiries.json', []);
array_unshift($log, [
    'at' => date('c'), 'name' => $name, 'email' => $email,
    'subject' => $subject, 'message' => $message,
    'ip' => $_SERVER['REMOTE_ADDR'] ?? '',
]);
write_json('enquiries.json', array_slice($log, 0, 500));

$sent = notify('Website enquiry: ' . $subject, $body, $email);

json_out([
    'ok' => true,
    'mailed' => $sent,
    'message' => $sent
        ? 'Thank you. We have your message and will come back to you.'
        : 'Thank you. Your message is saved — if you need an answer quickly, phone +27 50 216-1423 or send us a WhatsApp.',
]);
