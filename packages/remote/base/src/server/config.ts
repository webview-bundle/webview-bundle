/** biome-ignore-all lint/complexity/noBannedTypes: expected */
import type { Context, Env, Hono, Schema } from 'hono';
import type { BlankEnv, BlankSchema } from 'hono/types';
import type { Update } from '../schema.js';
import type { Exception } from './exception.js';

export type SignaturePolicy = 'strict' | 'optional' | 'off';

export interface ExceptionContext<E extends Env = any> {
  context: Context<E>;
  exception: Exception;
}

export interface ErrorContext<E extends Env = any> {
  context: Context<E>;
  error: Error;
}

export interface AccessContext<E extends Env = any> {
  context: Context<E>;
  /**
   * The status of response.
   * If the request was forwarded to the origin, `undefined` will be set.
   */
  status: number | undefined;
  /**
   * Time until the response was ready, in milliseconds.
   */
  duration: number;
}

export interface GetUpdateParams<E extends Env = any> {
  context: Context<E>;
  runtimeVersion: number;
  channel?: string;
}

export interface DownloadParams<E extends Env = any> {
  context: Context<E>;
  bundleName: string;
  version: string;
}

export interface AccessConfig<E extends Env = any> {
  log?: (ctx: AccessContext<E>) => void | Promise<void>;
}

export interface Config<
  E extends Env = BlankEnv,
  S extends Schema = BlankSchema,
  BasePath extends string = '/',
> {
  getUpdate: (params: GetUpdateParams<E>) => Promise<Update | null>;
  download: (params: DownloadParams<E>) => Promise<Response | undefined>;
  app?: Hono<E, S, BasePath>;
  /**
   * @default 'optional'
   */
  signaturePolicy?: SignaturePolicy;
  disableIfNoneMatch?: boolean;
  /**
   * Handle known exception.
   * Return a response to replace the default one.
   */
  handleException?: (
    ctx: ExceptionContext<E>
  ) => Response | Promise<Response | undefined> | undefined;
  /**
   * Called when an unexpected error has been occurred.
   *
   * @default 'console.error' the error.
   */
  onError?: (ctx: ErrorContext<E>) => void | Promise<void>;
  /**
   * Handle an unexpected error.
   * Return a response to replace the default one, which does not contain any detail of the error.
   *
   * The response is sent after the returns promise settles.
   */
  handleError?: (ctx: ErrorContext<E>) => Response | Promise<Response | undefined> | undefined;
  /**
   * Configuration for access.
   *
   * Set this value `false` to turn off the access log.
   *
   * @default `true`
   */
  access?: boolean | AccessConfig<E>;
}
