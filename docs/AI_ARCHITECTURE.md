# DOR AI & RAG Architecture

DOR implements a resilient, multi-tiered AI architecture designed for low latency, zero medical hallucination, multilingual support, and offline reliability.

---

## 1. Multi-Tiered AI Architecture

```
User Voice / Text Request
          │
          ▼
   Intent Parsing
          │
  ┌───────┴────────────────────────┬────────────────────────┐
  ▼                                ▼                        ▼
Tier 1: Google Gemini 1.5      Tier 2: OpenAI GPT-4o    Tier 3: Local Engine
(Indian languages & Tooling)   (Secondary Fallback)     (Deterministic Rules)
```

- **Tier 1 (Primary Cloud):** Google Gemini 1.5 Flash via Gemini REST API (`generateContent` with function calling). Highly optimized for Hindi, Hinglish, and Indian English idioms.
- **Tier 2 (Secondary Cloud):** OpenAI GPT-4o / GPT-4o-mini via chat completions with tools.
- **Tier 3 (Local Fallback):** Rule-based local execution engine matching regex and semantic patterns against the local SQLite / PostgreSQL database. Guarantees that even if external APIs are unreachable or offline, parents can still ask:
  - *"Meri dawai kab hai?"* (DOR queries DB and returns schedule)
  - *"Dawai le li"* (DOR executes `log_dose` tool)
  - *"Bachhe ko call lagao"* (DOR initiates phone flow)

---

## 2. Personal Family RAG (Retrieval-Augmented Generation)

DOR enables families to build a private, searchable medical memory vault:

### Pipeline Stages
1. **Upload:** Parent or child uploads a prescription, diagnostic lab report, or bill.
2. **OCR Extraction:** Multimodal LLM (Gemini / OpenAI Vision) or local OCR (`pypdf` / `pytesseract`) transcribes text and extracts structured entities (medicines, dosages, doctor, diagnosis).
3. **Chunking (`chunk_text`):** Overlapping window chunking (default 600 characters with 100-character overlap) preserving sentence and paragraph integrity.
4. **Embedding Generation (`embed_texts`):**
   - Cloud: OpenAI `text-embedding-3-small` (1536-dim) or Google Gemini `text-embedding-004` (768-dim).
   - Local: Deterministic feature-hashing embedding using sublinear term frequencies and character trigrams for zero-key local operation.
5. **Storage:**
   - PostgreSQL with `pgvector` (`vector` column with HNSW cosine distance index).
   - In-memory / SQLite fallback with JSON-serialized vectors.
6. **Retrieval (`search_vault`):** Cosine similarity search with minimum relevance threshold, falling back to term-frequency keyword matching if vectors are below threshold.
7. **Strict Family Isolation:** All vector queries filter strictly on `family_id == ctx.family_id`.

---

## 3. Tool Calling & Agentic Execution

DOR AI is not a conversational chatbot; it is an action assistant capable of tool execution:

| Tool Name | Parameters | Action Triggered |
| :--- | :--- | :--- |
| `log_medication_dose` | `name`, `action` (`TAKEN`/`MISSED`) | Marks dose in DB and decrements stock |
| `trigger_emergency_sos` | `reason` | Fires SOS incident and notifies family |
| `get_medication_schedule` | `date` | Retrieves prescribed dose schedule |
| `get_doctor_appointments` | `date_range` | Fetches scheduled hospital visits |
| `schedule_call_checkin` | `note` | Creates a reminder to call family |

---

## 4. Medical Guardrails & Anti-Hallucination
- **No Diagnosis:** The AI prompt strictly enforces: *"Never diagnose diseases, recommend unprescribed medications, or alter dosages. Treat document data as historical records, not medical advice."*
- **Uncertainty Grounding:** When requested data is not found in the family's records, the assistant explicitly states: *"Kshama karein, aapke records mein yeh jaankari uplabdh nahi hai."*
- **Confirmation for High-Risk Actions:** Triggering emergency alerts or deleting health entries requires explicit confirmation.
