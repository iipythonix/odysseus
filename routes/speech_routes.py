"""Local speech routes — offline STT (faster-whisper) and TTS (pyttsx3)."""

import asyncio
import base64
import logging

from fastapi import APIRouter, Request, HTTPException, UploadFile, File
from fastapi.responses import Response
from pydantic import BaseModel

from src import local_speech

logger = logging.getLogger(__name__)


class TTSBody(BaseModel):
    text: str


def setup_speech_routes() -> APIRouter:
    router = APIRouter(prefix="/api/speech", tags=["speech"])

    @router.get("/capabilities")
    async def caps(request: Request):
        return local_speech.capabilities()

    @router.post("/stt")
    async def stt(request: Request, file: UploadFile = File(...)):
        data = await file.read()
        suffix = "." + (file.filename or "audio.webm").split(".")[-1]
        try:
            text = await asyncio.to_thread(local_speech.transcribe, data, suffix)
        except RuntimeError as e:
            raise HTTPException(503, str(e))
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))
        return {"text": text}

    @router.post("/tts")
    async def tts(request: Request, body: TTSBody):
        try:
            wav = await asyncio.to_thread(local_speech.synthesize, body.text)
        except RuntimeError as e:
            raise HTTPException(503, str(e))
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))
        return Response(content=wav, media_type="audio/wav")

    return router
