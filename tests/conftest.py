import pytest

GUEST_ENV = ("GUEST_API_KEY", "NVIDIA_API_KEY", "GROQ_API_KEY", "GUEST_BASE_URL", "GUEST_MODELS", "COUNCIL_NO_GUEST")


@pytest.fixture(autouse=True)
def _no_guest_credentials(monkeypatch):
    """No test may pick up a real guest key from the environment and call out with it."""
    for var in GUEST_ENV:
        monkeypatch.delenv(var, raising=False)
