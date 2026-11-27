from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError

from sqlalchemy.orm import sessionmaker
from starlette.concurrency import run_in_threadpool

from app.api import notifications, routes
from app.core.config import Settings
from app.services.crm import Problem


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    engine = create_engine(settings.database_url, pool_pre_ping=True)

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            await run_in_threadpool(engine.dispose)

    app = FastAPI(title="Контур CRM", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.sessions = sessionmaker(engine, expire_on_commit=False)
    app.state.notifications = notifications.Notifications()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.origins),
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.exception_handler(Problem)
    async def problem_handler(_request: Request, error: Problem):
        headers = {"WWW-Authenticate": "Bearer"} if error.status == 401 else None
        return JSONResponse({"detail": error.detail}, status_code=error.status, headers=headers)

    @app.exception_handler(IntegrityError)
    async def integrity_handler(_request: Request, _error: IntegrityError):
        return JSONResponse({"detail": "Изменение нарушает ограничения базы данных"}, status_code=409)

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_request: Request, error: RequestValidationError):
        fields = [{key: item[key] for key in ("loc", "type")} for item in error.errors()]
        return JSONResponse({"detail": fields}, status_code=422)

    app.include_router(routes.router)
    app.include_router(notifications.router)
    return app
