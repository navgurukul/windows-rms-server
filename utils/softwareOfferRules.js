// Pure helpers that decide what /api/softwares/notInstalled may offer to a device.
// No database or network access here, so they can be tested with plain `node`.

// Agent builds 1.4.1 and 1.4.2 (released 31 Oct and 5 Nov 2026) download a full
// rms-repository installer and then throw `ReferenceError: silentArgs is not defined`
// for every non-Inno installer, so the install always fails and the file is downloaded
// again at the next app start. Until a fixed agent is released we do not offer those
// installers to these builds.
//
// Override with SOFTWARE_REPO_EXE_BLOCKED_AGENT_VERSIONS="1.4.1,1.4.2" (comma separated,
// exact match). Set it to an empty string to switch the hold-back off.
const DEFAULT_BLOCKED_AGENT_VERSIONS = ['1.4.1', '1.4.2'];

function getBlockedAgentVersions(env = process.env) {
    const raw = env.SOFTWARE_REPO_EXE_BLOCKED_AGENT_VERSIONS;
    if (raw === undefined || raw === null) return DEFAULT_BLOCKED_AGENT_VERSIONS.slice();
    return String(raw)
        .split(',')
        .map(v => v.trim())
        .filter(Boolean);
}

function isInnoInstaller(software) {
    if (String(software.installer_type || '').toLowerCase() === 'inno') return true;
    const name = String(software.software_name || '').toLowerCase();
    const file = String(software.winget_id || '').toLowerCase();
    return name.includes('inno') || name.includes('aitutor') || name.includes('ai-tutor') || name.includes('ai tutor') ||
        file.includes('inno') || file.includes('aitutor');
}

// A file hosted in our own repository that the agent has to run as an installer
// (not a script, not a portable app, not a winget package).
function isRepoInstallerExecutable(software) {
    return software.source === 'rms-repository' && !software.is_portable && !isInnoInstaller(software);
}

function shouldHoldBackRepoInstaller(software, agentVersion, blockedVersions) {
    if (!isRepoInstallerExecutable(software)) return false;
    const version = String(agentVersion || '').trim();
    return blockedVersions.includes(version);
}

// The database column defaults to 'winget', which is wrong for files in rms-repository
// and made agents pass winget flags to NSIS/Inno installers. Treat 'winget' on a
// non-winget source as "not set" and fall back to a guess.
function resolveInstallerType(software) {
    const stored = String(software.installer_type || '').trim().toLowerCase();
    if (stored && !(stored === 'winget' && software.source !== 'winget')) return stored;

    if (software.source === 'rms-repository') {
        if (isInnoInstaller(software)) return 'inno';
        if (String(software.winget_id || '').toLowerCase().endsWith('.msi')) return 'msi';
        return 'custom_exe';
    }
    return software.source === 'script' ? 'script' : 'winget';
}

module.exports = {
    DEFAULT_BLOCKED_AGENT_VERSIONS,
    getBlockedAgentVersions,
    isInnoInstaller,
    isRepoInstallerExecutable,
    shouldHoldBackRepoInstaller,
    resolveInstallerType,
};
