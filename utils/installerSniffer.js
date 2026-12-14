const fs = require('fs');

const SCAN_BYTES = 8 * 1024 * 1024;
const MARKERS = [
    { type: 'nsis', needle: Buffer.from('Nullsoft Install System') },
    { type: 'inno', needle: Buffer.from('Inno Setup') },
];

function detectInstallerTypeFromBuffer(buf, fileName = '') {
    if (/\.msi$/i.test(fileName)) return 'msi';
    for (const { type, needle } of MARKERS) {
        if (buf.includes(needle)) return type;
    }
    return null;
}

function detectInstallerType(filePath) {
    try {
        if (/\.msi$/i.test(filePath)) return 'msi';
        const fd = fs.openSync(filePath, 'r');
        try {
            const size = Math.min(fs.fstatSync(fd).size, SCAN_BYTES);
            const buf = Buffer.alloc(size);
            fs.readSync(fd, buf, 0, size, 0);
            return detectInstallerTypeFromBuffer(buf, filePath);
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return null;
    }
}

module.exports = { detectInstallerType, detectInstallerTypeFromBuffer };
