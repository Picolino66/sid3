import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './modules/app.module';
import { getUploadRequestTimeoutMs } from './config/upload.config';
import { S3GatewayService } from './modules/s3/s3-gateway.service';
import { S3_BASE_PATH } from './modules/s3/s3.config';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'http';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  // Interface compatível com S3. Registrada antes dos body parsers do Nest: os handlers leem o corpo
  // cru (necessário para conferir assinaturas e para gravar envios grandes direto em disco).
  const s3Gateway = app.get(S3GatewayService);
  app.use(S3_BASE_PATH, (request: Request, response: Response, next: NextFunction) => {
    s3Gateway.handle(request, response).catch(next);
  });

  app.setGlobalPrefix('api/v1');
  app.enableCors();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true
    })
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SID3 API')
    .setDescription('Drive-backed storage gateway API for SID3 MVP.')
    .setVersion('1.0.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-SID3-API-Key' }, 'apiKeyAuth')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  const server = app.getHttpServer() as Server;
  server.requestTimeout = getUploadRequestTimeoutMs();
  await app.listen(port);
}

void bootstrap();
