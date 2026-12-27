# Oracle Cloud VM deployment

This is an optional second deployment. The public Render app remains separate. A VM starts with a new database unless you explicitly restore a backup. The VM runs both application workers, PostgreSQL, Redis and Caddy. It keeps simulating without an open browser while the VM and database are healthy. Both workers share the host.

## Prepare the host

1. In the Oracle home region, check [Always Free eligibility and idle reclamation](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). Choose an eligible Ubuntu Ampere A1 VM within the available allowance. Confirm the cost estimate before creating resources. Capacity varies by region.
2. Point a DNS name at the VM. Allow inbound TCP 80 and 443 in both the cloud network and the host firewall. Restrict SSH to your administration address. Keep ports 3000, 5432 and 6379 private.
3. Install Git and [Docker Engine with Compose](https://docs.docker.com/engine/install/ubuntu/). Enable Docker at boot. Use an account authorized to manage the VM's Docker daemon.

## Launch

Run once from a new checkout. Keep the generated file private. Use your real public hostname without a URL scheme.

~~~sh
git clone https://github.com/rajhemant076/Krikbuzz.git
cd Krikbuzz
umask 077
test ! -e .env.vm && {
  echo 'SITE_DOMAIN=cricket.example.org'
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"
  echo "JWT_SECRET=$(openssl rand -hex 48)"
  echo 'GROQ_API_KEY='
} > .env.vm
editor .env.vm
export COMPOSE_FILE=compose.yaml:compose.vm.yaml
docker compose --env-file .env.vm config --quiet
docker compose --env-file .env.vm up -d --build --wait
docker compose --env-file .env.vm ps
~~~

Supply the Groq key before launch for commentary, moderation and recaps. Wicket push notifications derive VAPID keys from JWT_SECRET unless `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set. Caddy terminates TLS and proxies WebSocket upgrades. Open the HTTPS domain and check the health endpoint, scorecard and live feed. From a development checkout with dependencies installed, run the smoke and offline scripts against the new URL.

## Verify idle cadence

Close all viewers. Wait at least 16 minutes after the deployment has settled, then run this read-only query on the VM. It checks actual stored timestamps, including both edges of the window, without sending requests to the web server.

~~~sh
export COMPOSE_FILE=compose.yaml:compose.vm.yaml
docker compose --env-file .env.vm exec -T db psql -U krikbuzz -d krikbuzz < deploy/cadence.sql
~~~

Expect at least 320 deliveries and a maximum gap of 3,000 ms or less. Investigate VM interruptions and database or simulator errors if it fails. Check the output after restarts as well. The check provides evidence for that window only.

## Updates and recovery

Back up PostgreSQL before updates. Keep backups outside the checkout. Reuse the same compose project directory, database password, JWT secret and named volumes. Do not run `down -v` against a deployment you want to keep.

~~~sh
export COMPOSE_FILE=compose.yaml:compose.vm.yaml
umask 077
docker compose --env-file .env.vm exec -T db pg_dump -U krikbuzz -Fc krikbuzz > "$HOME/krikbuzz-$(date +%s).dump"
git pull --ff-only
docker compose --env-file .env.vm up -d --build --wait
~~~

For rollback, check out the last known compatible revision and repeat the build. New migrations may require restoring a matching database backup into a separate volume before switching over.

## Public acceptance

After validating DNS and HTTPS, set the GitHub Actions repository variable `ORACLE_LIVE_URL` to your HTTPS origin without a trailing slash. Open **Public 50-client acceptance**, choose **Run workflow** on the deployed revision and select **oracle**. The workflow checks the public PWA shell, both Redis hubs, 100 consecutive balls, 10 reconnects, three-highlight AI recaps and persisted commentary. Automatic runs on workflow changes still use Render. Configure `GROQ_API_KEY` privately on the VM before testing. The optional `GROQ_SUMMARY_MODEL` overrides the default summary model.
