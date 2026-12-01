<?php
// Buzepol Marker Logger — online configuratie.
//
// Kopieer dit bestand naar config.php en vul de waarden in.
// Voorkeur: zet config.php BUITEN de webroot, in  <map boven public_html>/buzepol-markers/config.php
// (wordt automatisch gevonden). Anders naast api.php; .htaccess blokkeert dan directe toegang.
//
// Een wachtwoord-hash maak je met check.php (formulier onderaan) of met:
//   php -r 'echo password_hash("jouw-wachtwoord", PASSWORD_DEFAULT), PHP_EOL;'
return [
    // Gehasht admin-wachtwoord (password_hash). Gebruikt voor de web-UI en de downloadpagina.
    'admin_password_hash' => '',

    // API-key voor Companion-URL's naar deze online instance (meestal niet nodig: Companion praat met de lokale server).
    'api_key' => 'VERVANG-DOOR-LANGE-WILLEKEURIGE-STRING',

    // PIN voor apparaten (telefoon/tablet) die online willen loggen.
    'pin' => '123456',

    // Sync-token: moet exact gelijk zijn aan "sync.token" in de lokale config.jsonc (minimaal 20 tekens).
    'sync_token' => 'VERVANG-DOOR-LANGE-WILLEKEURIGE-STRING',

    // Tijdzone voor TOD-weergave.
    'timezone' => 'Europe/Amsterdam',

    // Optioneel: map voor de SQLite-database. Leeg = automatisch:
    //   1) <map boven de webroot>/buzepol-markers-data  (als die schrijfbaar is)
    //   2) ./data  (afgeschermd met .htaccess)
    'data_dir' => '',
];
