"""SMS gateway adapters: Twilio, Fast2SMS and a Console provider for dev/demo."""
import logging
from abc import ABC, abstractmethod
from typing import Optional

import httpx

from config import settings

logger = logging.getLogger("dor.sms")

OTP_TEMPLATE = "{code} is your DOR login code. It is valid for {minutes} minutes. Never share it with anyone."


class SmsProvider(ABC):
    name = "base"

    @abstractmethod
    def send(self, to: str, body: str) -> bool:
        """Deliver a plain text SMS. Returns True when the gateway accepted the message."""

    def send_otp(self, to: str, code: str) -> bool:
        minutes = max(1, settings.otp_ttl_seconds // 60)
        return self.send(to, OTP_TEMPLATE.format(code=code, minutes=minutes))


class ConsoleSmsProvider(SmsProvider):
    """Writes messages to the log. Never prints content in production."""

    name = "console"

    def send(self, to: str, body: str) -> bool:
        if settings.is_production:
            logger.error("No SMS provider configured; message to %s was NOT delivered", to)
            return False
        logger.info("[console-sms] to=%s body=%s", to, body)
        return True


class TwilioSmsProvider(SmsProvider):
    name = "twilio"

    def __init__(self, account_sid: str, auth_token: str, from_number: str) -> None:
        self.account_sid = account_sid
        self.auth_token = auth_token
        self.from_number = from_number

    def send(self, to: str, body: str) -> bool:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Messages.json"
        try:
            res = httpx.post(
                url,
                data={"To": to, "From": self.from_number, "Body": body},
                auth=(self.account_sid, self.auth_token),
                timeout=10,
            )
            if res.status_code in (200, 201):
                return True
            logger.error("Twilio SMS failed: %s %s", res.status_code, res.text[:200])
        except httpx.HTTPError:
            logger.exception("Twilio SMS request error")
        return False


class Fast2SmsProvider(SmsProvider):
    name = "fast2sms"
    URL = "https://www.fast2sms.com/dev/bulkV2"

    def __init__(self, api_key: str) -> None:
        self.api_key = api_key

    @staticmethod
    def _local_number(to: str) -> str:
        digits = "".join(ch for ch in to if ch.isdigit())
        return digits[-10:]

    def _post(self, payload: dict) -> bool:
        try:
            res = httpx.post(self.URL, json=payload, headers={"authorization": self.api_key}, timeout=10)
            data = res.json() if res.content else {}
            if res.status_code == 200 and data.get("return") is True:
                return True
            logger.error("Fast2SMS failed: %s %s", res.status_code, str(data)[:200])
        except (httpx.HTTPError, ValueError):
            logger.exception("Fast2SMS request error")
        return False

    def send(self, to: str, body: str) -> bool:
        return self._post({"route": "q", "message": body, "numbers": self._local_number(to), "flash": 0})

    def send_otp(self, to: str, code: str) -> bool:
        return self._post({"route": "otp", "variables_values": code, "numbers": self._local_number(to)})


def get_sms_provider(name: Optional[str] = None) -> SmsProvider:
    choice = (name or settings.sms_provider or "auto").lower()
    has_twilio = bool(settings.twilio_account_sid and settings.twilio_auth_token and settings.twilio_from_number)
    has_fast2sms = bool(settings.fast2sms_api_key)

    if choice == "auto":
        choice = "twilio" if has_twilio else "fast2sms" if has_fast2sms else "console"

    if choice == "twilio":
        if not has_twilio:
            logger.warning("SMS_PROVIDER=twilio but credentials are missing; using console provider")
            return ConsoleSmsProvider()
        return TwilioSmsProvider(settings.twilio_account_sid, settings.twilio_auth_token, settings.twilio_from_number)
    if choice == "fast2sms":
        if not has_fast2sms:
            logger.warning("SMS_PROVIDER=fast2sms but FAST2SMS_API_KEY is missing; using console provider")
            return ConsoleSmsProvider()
        return Fast2SmsProvider(settings.fast2sms_api_key)
    return ConsoleSmsProvider()
