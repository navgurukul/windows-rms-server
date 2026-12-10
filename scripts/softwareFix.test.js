// Run with:  node --test scripts/softwareFix.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Rules = require('../utils/softwareOfferRules');
const { detectInstallerType, detectInstallerTypeFromBuffer } = require('../utils/installerSniffer');

const ella = { software_name: 'Ella', winget_id: 'Ella_0.1.27_x64-setup.exe', source: 'rms-repository', installer_type: 'winget', is_portable: false };
const aiTutorScript = { software_name: 'AI Tutor', winget_id: 'install-aitutor.ps1', source: 'script', installer_type: 'winget' };
const chrome = { software_name: 'google-chrome', winget_id: 'Google.Chrome', source: 'winget', installer_type: 'winget' };
const portable = { software_name: 'Tool', winget_id: 'tool.exe', source: 'rms-repository', is_portable: true };
const inno = { software_name: 'AITutor Setup', winget_id: 'AITutor-Setup.exe', source: 'rms-repository', installer_type: 'winget' };

const blocked = Rules.getBlockedAgentVersions({});

test('default blocked agent versions are 1.4.1 and 1.4.2', () => {
    assert.deepEqual(blocked, ['1.4.1', '1.4.2']);
});

test('env var overrides and empty string switches it off', () => {
    assert.deepEqual(Rules.getBlockedAgentVersions({ SOFTWARE_REPO_EXE_BLOCKED_AGENT_VERSIONS: '1.4.2, 1.5.0' }), ['1.4.2', '1.5.0']);
    assert.deepEqual(Rules.getBlockedAgentVersions({ SOFTWARE_REPO_EXE_BLOCKED_AGENT_VERSIONS: '' }), []);
});

test('NSIS-style repo installer is held back from 1.4.1 and 1.4.2 only', () => {
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '1.4.2', blocked), true);
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '1.4.1', blocked), true);
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '1.4.3', blocked), false);
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '1.3.0', blocked), false);
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '0.0.0', blocked), false);
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, null, blocked), false);
});

test('scripts, winget, portable and Inno installers are never held back', () => {
    for (const sw of [aiTutorScript, chrome, portable, inno]) {
        assert.equal(Rules.shouldHoldBackRepoInstaller(sw, '1.4.2', blocked), false, sw.software_name);
    }
});

test('empty block list holds nothing back', () => {
    assert.equal(Rules.shouldHoldBackRepoInstaller(ella, '1.4.2', []), false);
});

test("installer_type 'winget' on a repository file is no longer passed to the agent", () => {
    assert.equal(Rules.resolveInstallerType(ella), 'custom_exe');
    assert.equal(Rules.resolveInstallerType(inno), 'inno');
    assert.equal(Rules.resolveInstallerType({ ...ella, installer_type: 'nsis' }), 'nsis');
    assert.equal(Rules.resolveInstallerType({ ...ella, installer_type: null, winget_id: 'x.msi' }), 'msi');
    assert.equal(Rules.resolveInstallerType(chrome), 'winget');
    assert.equal(Rules.resolveInstallerType(aiTutorScript), 'script');
});

test('sniffer recognises NSIS, Inno and MSI and returns null otherwise', () => {
    assert.equal(detectInstallerTypeFromBuffer(Buffer.from('MZ....Nullsoft Install System v3.08....')), 'nsis');
    assert.equal(detectInstallerTypeFromBuffer(Buffer.from('MZ....Inno Setup Setup Data (6.2.2)....')), 'inno');
    assert.equal(detectInstallerTypeFromBuffer(Buffer.from('MZ plain'), 'thing.msi'), 'msi');
    assert.equal(detectInstallerTypeFromBuffer(Buffer.from('MZ plain exe')), null);
});

test('sniffer reads real files and never throws', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sniff-'));
    const nsis = path.join(dir, 'a.exe');
    fs.writeFileSync(nsis, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000), Buffer.from('Nullsoft Install System v3.08')]));
    assert.equal(detectInstallerType(nsis), 'nsis');
    assert.equal(detectInstallerType(path.join(dir, 'missing.exe')), null);
    fs.rmSync(dir, { recursive: true, force: true });
});
