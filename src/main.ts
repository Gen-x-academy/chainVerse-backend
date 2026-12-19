import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import compression from 'compression';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { DeprecationInterceptor } from './common/deprecation/deprecation.interceptor';
import { DiscoveryProtectionMiddleware } from './discovery/discovery-protection.middleware';

// Note: standalone src/express/ server has been removed — all routes are served by NestJS.
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));

  app.setGlobalPrefix('api', { exclude: ['/health'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // Compress all responses — must be first so every subsequent handler sends compressed output
  app.use(compression());

  // Body size limits for security
  const express = await import('express');
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ limit: '1mb', extended: true }));

  // Security headers
  app.use(helmet());

  // CAPSTONE-032: protect public discovery from scraping (rate limits,
  // enumeration resistance, bot controls and cache policy). Registered before
  // routing so it applies to every public discovery endpoint.
  app.use(DiscoveryProtectionMiddleware.create());

  // Configure CORS
  app.enableCors({
    origin: process.env.ALLOWED_ORIGINS?.split(',') ?? [
      'http://localhost:3000',
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
      'Idempotency-Key',
      'X-Cursor',
      'X-Page-Cursor',
      'X-Requested-With',
    ],
    exposedHeaders: ['X-Request-ID', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Retry-After', 'X-Next-Cursor'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      stopAtFirstError: true,
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  // Wrap all successful responses in the standard ApiResponse envelope
  app.useGlobalInterceptors(
    new TransformInterceptor(),
    new DeprecationInterceptor(app.get('Reflector')),
  );

  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('ChainVerse API')
      .setDescription(
        [
          'ChainVerse backend REST API documentation.',
          '',
          'CAPSTONE-050 (Governance): charter acceptance records explicit participant approvals ',
          'with actor, charter hash, version, timestamp, expiry and replay-resistant intent. ',
          'Endpoints are deny-by-default, tenant-scoped, and audit records never contain private payloads.',
        ].join(''),
      )
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .addTag(
        'Charter Acceptance',
        'CAPSTONE-050 — record and query explicit charter acceptance (actor, charter hash, version, timestamp, expiry, replay-resistant intent).',
      )
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
    console.log('Swagger UI available at /api/docs');
  } else {
    // Keep OpenAPI generation available for tooling even when the UI is disabled.
    const config = new DocumentBuilder()
      .setTitle('ChainVerse API')
      .setDescription('ChainVerse backend REST API documentation')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { supportedSubmitMethods: [] },
    });
  }

  app.enableShutdownHooks();

  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT') ?? 3000;
  await app.listen(port);
  const pinoLogger = app.get(Logger);
  pinoLogger.log(`Application is running on port ${port}`);
}
bootstrap();
