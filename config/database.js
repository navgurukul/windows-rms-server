// server/config/database.js
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: process.env.DB_PORT,
    max: parseInt(process.env.DB_POOL_MAX, 10) || 50,
    idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT_MS, 10) || 30000,
    connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10) || 5000,
    statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT_MS, 10) || 15000,
    query_timeout: parseInt(process.env.DB_QUERY_TIMEOUT_MS, 10) || 15000,
    idle_in_transaction_session_timeout: parseInt(process.env.DB_IDLE_IN_TX_TIMEOUT_MS, 10) || 20000,
    keepAlive: true,
    ssl: {
        rejectUnauthorized: false
    }
});

pool.on('error', (err) => {
    console.error('[DB Pool] Unexpected error on idle client:', err.message);
});

async function createSoftwareSeeder() {
    try {
        const softwareExists = await pool.query('SELECT * FROM softwares');
        if (softwareExists.rows.length > 0) {
            return;
        }
        await pool.query('INSERT INTO softwares (software_name, winget_id) VALUES ($1, $2)', ['obs-studio', 'OBSProject.OBSStudio']);
        await pool.query('INSERT INTO softwares (software_name, winget_id) VALUES ($1, $2)', ['brave', 'Brave.Brave']);
        await pool.query('INSERT INTO softwares (software_name, winget_id) VALUES ($1, $2)', ['vlc', 'VideoLAN.VLC']);
        // await pool.query('INSERT INTO softwares (software_name) VALUES ($1)', ['flux']);
        // await pool.query('INSERT INTO softwares (software_name) VALUES ($1)', ['everything']);
        // await pool.query('INSERT INTO softwares (software_name) VALUES ($1)', ['discord']);
    } catch (error) {
        console.error('Error creating software seeder:', error);
        throw error;
    }
}

module.exports = {
    pool,
    createSoftwareSeeder
};
