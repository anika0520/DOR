# DOR Infrastructure & Deployment Guide

DOR supports multi-environment deployments ranging from local single-command development to cloud-scale AWS ECS Fargate container deployments.

---

## 1. Local Development Stack

Run the complete multi-service stack with a single command from the repository root:

```bash
# 1. Environment variables
cp .env.example .env

# 2. Spin up PostgreSQL (with pgvector:pg16), Redis 7, Backend API, Web App, and Nginx
POSTGRES_PASSWORD=dor_dev_password docker compose up --build
```

### Endpoints
- **Web Dashboard:** `http://localhost:3000`
- **Backend API:** `http://localhost:8000`
- **API Swagger Docs:** `http://localhost:8000/docs`
- **PostgreSQL:** `localhost:5432` (db: `dor`, user: `dor`)
- **Redis:** `localhost:6379`

---

## 2. Production Containerization

### Backend API (`services/api/Dockerfile`)
- Multi-stage Python 3.11-slim build.
- Non-root user execution (`USER appuser`).
- System dependencies for OCR (`tesseract-ocr`, `tesseract-ocr-hin`, `libpq-dev`).
- Production ASGI server (`uvicorn` with configurable workers).

### Web Application (`apps/web/Dockerfile`)
- Multi-stage Node.js 22-alpine build.
- Standalone output build (`output: 'standalone'` in Next.js config).
- Minimal Alpine runtime container (~120MB image size).

---

## 3. Cloud Infrastructure as Code (Terraform)

Located in `infra/terraform/`:
- **Network (`network.tf`):** Dedicated VPC with public and private subnets across 2 Availability Zones, Internet Gateway, and NAT Gateways.
- **ECS Cluster (`ecs.tf`):** AWS ECS Fargate cluster with Auto-Scaling (CPU/Memory targets).
- **Application Load Balancer (`ecs.tf`):** ALB with HTTP/HTTPS listeners, health check routing (`/health` on port 8000 for API, `/` on port 3000 for web).
- **Secrets Management (`secrets.tf`):** AWS Secrets Manager / SSM Parameter Store for database credentials, JWT secrets, and API keys.

### Provisioning
```bash
cd infra/terraform
terraform init
terraform plan -var="environment=production"
terraform apply
```

---

## 4. Environment Variables Reference

| Variable | Description | Default / Example |
| :--- | :--- | :--- |
| `ENVIRONMENT` | Runtime environment (`development`, `test`, `production`) | `development` |
| `DATABASE_URL` | SQLAlchemy database connection string | `postgresql+psycopg2://dor:pw@localhost:5432/dor` |
| `REDIS_URL` | Redis caching & queue connection | `redis://localhost:6379/0` |
| `SECRET_KEY` | 256-bit secret for signing HS256 JWT tokens | `min-32-chars-secret` |
| `DEMO_MODE` | Enables test accounts & pre-filled OTP | `true` |
| `REQUIRE_AUTH` | Enforces mandatory JWT on all endpoints | `false` (dev) / `true` (prod) |
| `GEMINI_API_KEY` | Google AI Studio API key | `AIzaSy...` |
| `OPENAI_API_KEY` | OpenAI API key | `sk-...` |
