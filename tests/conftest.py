import pytest

GPT_ENV = ("GPT_API_KEY", "GROQ_API_KEY", "GPT_BASE_URL", "GPT_MODELS", "COUNCIL_NO_GPT")


@pytest.fixture(autouse=True)
def _no_gpt_credentials(monkeypatch):
    """No test may pick up a real GPT key from the environment and call out with it."""
    for var in GPT_ENV:
        monkeypatch.delenv(var, raising=False)
