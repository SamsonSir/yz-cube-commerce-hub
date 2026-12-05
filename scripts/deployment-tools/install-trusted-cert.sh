#!/bin/sh
# Run on ai-box only after the DNS challenge is validated and the leaf certificate is issued.
set -eu
cd "$HOME/yz-cube-tools-deploy"
domain=yz-tools.aicbec.cn
source_dir="$PWD/acme-account/${domain}_ecc"
test -s "$source_dir/fullchain.cer"
test -s "$source_dir/$domain.key"
openssl x509 -in "$source_dir/fullchain.cer" -checkhost "$domain" -noout
openssl x509 -in "$source_dir/fullchain.cer" -checkend 86400 -noout
openssl verify -CAfile /etc/ssl/certs/ca-certificates.crt -untrusted "$source_dir/ca.cer" "$source_dir/$domain.cer"
stamp=$(date +%Y%m%d%H%M%S)
cp -p nginx.conf "nginx.conf.before-trusted-$stamp"
cp -p app.env "app.env.before-trusted-$stamp"
mkdir -p tls/trusted
chmod 700 tls/trusted
cp "$source_dir/fullchain.cer" tls/trusted/fullchain.pem
cp "$source_dir/$domain.key" tls/trusted/privkey.pem
chmod 600 tls/trusted/privkey.pem
cat > nginx.conf <<'NGINX'
server {
    listen 80;
    server_name _;
    return 308 https://yz-tools.aicbec.cn$request_uri;
}
server {
    listen 443 ssl default_server;
    server_name _;
    ssl_certificate /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/privkey.pem;
    return 308 https://yz-tools.aicbec.cn$request_uri;
}
server {
    listen 443 ssl;
    server_name yz-tools.aicbec.cn;
    ssl_certificate /etc/nginx/tls/trusted/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/trusted/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 50m;
    proxy_read_timeout 300s;
    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
NGINX
# A read-only bind mount may retain the old inode; overwrite in place and validate before reload.
if ! sudo docker compose exec -T proxy nginx -t; then
 cat "nginx.conf.before-trusted-$stamp" > nginx.conf
 exit 1
fi
python3 - <<'PY'
from pathlib import Path
import re
p=Path('app.env');s=p.read_text()
for field in ['WEB_ORIGIN','PUBLIC_API_ORIGIN']:
 value=field+'=https://yz-tools.aicbec.cn'
 s=re.sub('^'+field+'=.*$',value,s,flags=re.M) if re.search('^'+field+'=',s,re.M) else s+'\n'+value+'\n'
p.write_text(s);p.chmod(0o600)
PY
sudo docker compose up -d --no-deps app
sudo docker compose exec -T proxy nginx -s reload
printf '%s\n' 'Trusted TLS installed; verify public hostname without --insecure before reporting complete.'
