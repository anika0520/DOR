# Contributing to DOR

Thank you for contributing to DOR (“दूरियों के पार, अपनों से जुड़ी एक डोर”). This document outlines coding standards, Git workflow, and quality gates for maintaining startup-grade code quality.

---

## 1. Development Principles
- **Elder Usability First:** All mobile and web interfaces must support large touch targets (minimum 48x48px), high contrast, readable typography, and intuitive voice navigation.
- **Connection, Not Surveillance:** Features must respect parental autonomy. No unannounced background surveillance, covert video streaming, or non-consensual location tracking.
- **Production-Ready Quality:** No fake mocks, stubbed functions, or placeholder bodies in production code paths.

---

## 2. Monorepo Organization
- `apps/web`: Next.js 16 (App Router), React 19, Tailwind CSS.
- `apps/mobile`: React Native, Expo SDK, TypeScript.
- `services/api`: FastAPI, Pydantic v2, SQLAlchemy 2.
- `services/workers`: Background worker tasks and Celery/ARQ handlers.
- `infra`: Terraform (AWS ECS Fargate), Docker configurations.
- `tests`: Pytest backend integration suite.

---

## 3. Pull Request Guidelines
1. **Branch Naming:** `feat/feature-name`, `fix/issue-description`, `test/coverage-expansion`.
2. **Pre-commit Quality Checks:**
   - Run backend test suite: `pytest -v tests/`
   - Run Playwright E2E: `cd apps/web && npx playwright test`
   - Type check: `npx tsc --noEmit` in both `apps/web` and `apps/mobile`
3. **Commit Messages:** Follow Conventional Commits (`feat: add hospital proximity sorting`, `fix: enforce family tenant isolation on pulse`).
