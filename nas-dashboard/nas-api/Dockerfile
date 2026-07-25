FROM python:3.12-alpine

WORKDIR /app

COPY server.py .

# No extra dependencies — uses only stdlib (http.server, sqlite3, json)

EXPOSE 3005

ENV PORT=3005
ENV KUMA_DB_PATH=/data/kuma.db
ENV NASAPI_DB_PATH=/data/nasapi.db

CMD ["python3", "server.py"]