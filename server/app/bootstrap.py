import os
from getpass import getpass

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api.schemas import UserCreate
from app.repositories.crm import Repository
from app.services.crm import bootstrap


def main() -> None:
    password = os.environ.get("BOOTSTRAP_PASSWORD") or getpass("Пароль первого администратора: ")
    try:
        UserCreate(password=password)
    except ValueError:

        raise SystemExit("Пароль должен содержать от 12 до 128 символов.") from None
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with Session(engine, expire_on_commit=False) as session:
            user = bootstrap(Repository(session), password)
            print(f"Логин администратора: {user.login}" if user else "Администратор уже существует.")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
