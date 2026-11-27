module.exports = {
  apps: [
    {
      name: 'sakhanet-whatsapp-center',
      script: 'npx',
      args: 'tsx server.ts',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      error_file: './storage/logs/pm2-error.log',
      out_file: './storage/logs/pm2-out.log',
      time: true,
    },
  ],
};
