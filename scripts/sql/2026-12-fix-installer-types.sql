-- One-off data fix, run by hand (psql) AFTER the code change is deployed. Not a drizzle migration.
--
-- Why: these rows have installer_type = 'winget' (the column default) and silent_args = {}.
-- The agent therefore ran plain NSIS installers with winget flags, the installer waited for
-- a click nobody could give, and the 10-minute watchdog killed it (recorded as a failure).
--
-- Checked on the server on 10 Dec 2026 by scanning the .exe files:
--   Ella_0.1.27_x64-setup.exe            Nullsoft Install System
--   Amazon-Future-Engineer-Setup*.exe    Nullsoft Install System
--   SamaSocial 1.0.0.exe                 Nullsoft Install System
--   Sama-System-Admin-Setup-1.4.1.exe    Nullsoft Install System
--   AITutor-Setup-*.exe                  Inno Setup (installed through the install-aitutor.ps1 script)
-- The agent's default switch for installer_type = 'nsis' is /S.

-- 1. Look first
SELECT id, software_name, winget_id, source, installer_type, silent_args, isactive
FROM softwares
ORDER BY id;

-- 2. Fix the NSIS installers
BEGIN;
UPDATE softwares
SET installer_type = 'nsis'
WHERE source = 'rms-repository'
  AND installer_type = 'winget'
  AND software_name IN ('Ella', 'sama-social', 'Amazon Future Engineer', 'Sama System Admin');
-- expect UPDATE 4 (fewer if a row already has another type); then check and COMMIT or ROLLBACK
SELECT id, software_name, installer_type FROM softwares WHERE installer_type = 'nsis';
COMMIT;

-- 3. Optional, to let devices that already hit the 3-failure limit try again once the fixed agent is out.
--    Only for the NSIS installers above. Do not run before the new agent is released.
-- DELETE FROM softwares_installed
-- WHERE issuccessful IS NOT TRUE
--   AND software_name IN ('Ella', 'sama-social', 'Amazon Future Engineer', 'Sama System Admin');
