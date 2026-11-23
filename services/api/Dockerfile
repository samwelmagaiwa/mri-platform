# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM maven:3.9-eclipse-temurin-21-alpine AS build
WORKDIR /build

COPY pom.xml .
# Download dependencies first (layer cache)
RUN mvn dependency:go-offline --no-transfer-progress 2>&1 || true

COPY src ./src
RUN mvn package -DskipTests

# ── Stage 2: Runtime ──────────────────────────────────────────────────────────
FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app

# xorriso burns patient CD/DVDs when BURNER_MODE=xorriso (the drive is passed in by
# docker-compose.burner.yml); unused otherwise.
RUN apk add --no-cache xorriso

# Non-root user for security
RUN addgroup -S mri && adduser -S mri -G mri \
    # Research export ZIPs and disc staging (named volumes mounted here inherit this ownership)
    && mkdir -p /var/lib/mri/research-exports /var/lib/mri/burn \
    && chown -R mri:mri /var/lib/mri
USER mri

COPY --from=build /build/target/*.jar app.jar

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/api/v1/health || exit 1

ENTRYPOINT ["java", "-jar", "app.jar"]
