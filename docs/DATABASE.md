# DOR Database Schema

This document outlines the core normalized database schema for DOR using PostgreSQL.

## 1. Core Identity & Relationships

### `users`
*   `id` (UUID, PK)
*   `phone` (String, Unique)
*   `email` (String, Unique)
*   `role` (Enum: PARENT, CHILD, FAMILY_MEMBER, ADMIN, SERVICE_PROVIDER, RESPONDER)
*   `first_name` (String)
*   `last_name` (String)
*   `profile_image_url` (String)
*   `language_preference` (String)
*   `created_at`, `updated_at` (Timestamps)

### `families`
*   `id` (UUID, PK)
*   `name` (String)
*   `created_by` (UUID, FK -> users.id)
*   `created_at`, `updated_at`

### `family_members`
*   `id` (UUID, PK)
*   `family_id` (UUID, FK -> families.id)
*   `user_id` (UUID, FK -> users.id)
*   `joined_at` (Timestamp)

### `permissions` (Privacy Center)
Controls exactly what a specific user can see about another user.
*   `id` (UUID, PK)
*   `grantor_id` (UUID, FK -> users.id) - e.g., The Parent
*   `grantee_id` (UUID, FK -> users.id) - e.g., The Child
*   `module` (Enum: HEALTH, LOCATION, EMERGENCY_LOCATION, FINANCIAL, MEDICATION, DOCUMENTS)
*   `can_view` (Boolean)
*   `can_edit` (Boolean)
*   `is_paused` (Boolean) - For temporary privacy
*   `updated_at`

## 2. Parent Profiles & Health

### `parent_profiles`
*   `user_id` (UUID, PK, FK -> users.id)
*   `date_of_birth` (Date)
*   `blood_group` (String)
*   `address` (Text)
*   `current_location_lat` (Float)
*   `current_location_lng` (Float)
*   `location_updated_at` (Timestamp)

### `health_profiles`
*   `id` (UUID, PK)
*   `user_id` (UUID, FK -> users.id)
*   `allergies` (Text[])
*   `chronic_conditions` (Text[])
*   `primary_physician_id` (UUID, FK -> doctors.id)

### `doctors`
*   `id` (UUID, PK)
*   `name` (String)
*   `specialty` (String)
*   `contact_number` (String)
*   `hospital_id` (UUID, FK -> hospitals.id)

### `hospitals`
*   `id` (UUID, PK)
*   `name` (String)
*   `address` (Text)

## 3. Medication Management

### `medications`
*   `id` (UUID, PK)
*   `user_id` (UUID, FK -> users.id)
*   `name` (String)
*   `dosage` (String)
*   `instructions` (Text)
*   `prescription_id` (UUID, FK -> documents.id)
*   `is_active` (Boolean)

### `medication_schedules`
*   `id` (UUID, PK)
*   `medication_id` (UUID, FK -> medications.id)
*   `time_of_day` (Time)
*   `frequency` (Enum: DAILY, WEEKLY, AS_NEEDED)
*   `days_of_week` (Int[])

### `medication_events` (The actual logging)
*   `id` (UUID, PK)
*   `schedule_id` (UUID, FK -> medication_schedules.id)
*   `scheduled_time` (Timestamp)
*   `status` (Enum: PENDING, TAKEN, MISSED, SKIPPED)
*   `skipped_reason` (Text)
*   `actioned_at` (Timestamp)

## 4. Appointments & Journeys

### `appointments`
*   `id` (UUID, PK)
*   `user_id` (UUID, FK -> users.id)
*   `doctor_id` (UUID, FK -> doctors.id)
*   `hospital_id` (UUID, FK -> hospitals.id)
*   `scheduled_at` (Timestamp)
*   `status` (Enum: CREATED, REMINDER, TRANSPORT, ARRIVED, COMPLETED, CANCELLED)
*   `transport_requested` (Boolean)

## 5. Documents & AI

### `documents`
*   `id` (UUID, PK)
*   `user_id` (UUID, FK -> users.id)
*   `type` (Enum: PRESCRIPTION, INSURANCE, REPORT, BILL, GOVT_ID)
*   `file_url` (String)
*   `extracted_text` (Text) - From OCR
*   `embedding` (vector(1536)) - For pgvector RAG
*   `is_verified` (Boolean)

## 6. Emergency System

### `emergency_incidents`
*   `id` (UUID, PK)
*   `user_id` (UUID, FK -> users.id)
*   `type` (Enum: MEDICAL, FALL, UNWELL, HOME, FAMILY, OTHER)
*   `status` (Enum: CREATED, ACKNOWLEDGED, RESPONDER_ASSIGNED, IN_PROGRESS, RESOLVED, CANCELLED)
*   `location_lat` (Float)
*   `location_lng` (Float)
*   `assigned_responder_id` (UUID, FK -> users.id, nullable)
*   `created_at`, `resolved_at` (Timestamps)

## 7. Timeline & Communication

### `timeline_events`
The backbone of the "Daily Pulse".
*   `id` (UUID, PK)
*   `family_id` (UUID, FK -> families.id)
*   `user_id` (UUID, FK -> users.id)
*   `category` (Enum: HEALTH, HOME, MEDICATION, EMERGENCY, COMMUNICATION)
*   `event_type` (String) - e.g., 'MEDICATION_TAKEN', 'BILL_PAID'
*   `description` (Text)
*   `severity` (Enum: INFO, IMPORTANT, CRITICAL)
*   `metadata` (JSONB)
*   `timestamp` (Timestamp)

### `audit_logs`
*   `id` (UUID, PK)
*   `actor_id` (UUID, FK -> users.id)
*   `target_user_id` (UUID, FK -> users.id)
*   `action` (String) - e.g., 'VIEWED_MEDICATION'
*   `ip_address` (String)
*   `timestamp` (Timestamp)
