import { Buffer } from 'node:buffer';
import type { WorkerArgs, WorkersDeploymentArgs } from '@pulumi/cloudflare';
import * as cloudflare from '@pulumi/cloudflare';
import type { R2BucketArgs } from '@pulumi/cloudflare/r2bucket.js';
import type { WorkersKvNamespaceArgs } from '@pulumi/cloudflare/workersKvNamespace.js';
import type { WorkerVersionArgs } from '@pulumi/cloudflare/workerVersion.js';
import * as pulumi from '@pulumi/pulumi';
import type { Optional } from './types.js';
import { override } from './utils.js';
import { getWorkerScript, type WorkerScriptConfig } from './worker.js';

export interface WebviewBundleRemoteProviderConfig {
  accountId: pulumi.Input<string>;
  bucket?: Optional<R2BucketArgs, 'accountId' | 'name'>;
  kv?: Optional<WorkersKvNamespaceArgs, 'accountId' | 'title'>;
  worker?: Optional<WorkerArgs, 'accountId' | 'name'>;
  /** Configuration injected into the default Worker; custom modules supply their own configuration. */
  workerConfig?: WorkerScriptConfig;
  workerVersion?: Optional<Omit<WorkerVersionArgs, 'workerId'>, 'accountId'>;
  workerDeploymentPercentage?: pulumi.Input<number>;
  workerDeploymentAnnotations?: WorkersDeploymentArgs['annotations'];
}

export class WebviewBundleRemoteProvider extends pulumi.ComponentResource {
  public readonly bucketName: pulumi.Output<string>;
  public readonly kvNamespaceId: pulumi.Output<string>;
  public readonly workerId: pulumi.Output<string>;
  public readonly workerVersionId: pulumi.Output<string>;
  public readonly workerDeploymentId: pulumi.Output<string>;

  constructor(
    name: string,
    config: WebviewBundleRemoteProviderConfig,
    opts?: pulumi.ComponentResourceOptions
  ) {
    super('webview-bundle:cloudflare:RemoteProvider', name, {}, opts);

    const {
      accountId,
      bucket: bucketArgs,
      kv: kvArgs,
      worker: workerArgs,
      workerConfig,
      workerVersion: workerVersionArgs,
      workerDeploymentPercentage = 100,
      workerDeploymentAnnotations,
    } = config;

    const bucket = new cloudflare.R2Bucket(
      'bucket',
      override({ accountId, name: 'webview-bundle' }, bucketArgs),
      { parent: this }
    );
    const bucketName = pulumi.output(bucket).apply(x => x.name);

    const kv = new cloudflare.WorkersKvNamespace(
      'kv',
      override({ accountId, title: 'webview-bundle' }, kvArgs),
      { parent: this }
    );

    const worker = new cloudflare.Worker(
      'worker',
      override({ accountId, name: 'webview-bundle' }, workerArgs),
      { parent: this, dependsOn: [bucket, kv] }
    );
    const workerName = pulumi.output(worker).apply(x => x.name);

    const defaultScriptName = workerName.apply(x => `${x}.mjs`);

    const workerMainModule =
      workerVersionArgs?.mainModule == null ? defaultScriptName : workerVersionArgs?.mainModule;
    const workerModules =
      workerVersionArgs?.modules == null
        ? [
            {
              name: workerMainModule,
              contentType: 'application/javascript+module',
              contentBase64: getWorkerScript(workerConfig).apply(code =>
                Buffer.from(code, 'utf8').toString('base64')
              ),
            },
          ]
        : workerVersionArgs.modules;
    const workerBindings = pulumi
      .all([workerVersionArgs?.bindings, bucketName, kv.id])
      .apply(([added = [], bucketName, namespaceId]) => {
        const required = [
          { type: 'r2_bucket', bucketName, name: 'BUCKET' },
          { type: 'kv_namespace', namespaceId, name: 'KV' },
        ];
        return [
          ...required.filter(({ name }) => added.every(binding => binding.name !== name)),
          ...added,
        ];
      });
    const workerCompatibilityFlags = pulumi
      .output(workerVersionArgs?.compatibilityFlags)
      .apply((added = []) => [...new Set(['nodejs_compat', ...added])]);

    const workerVersion = new cloudflare.WorkerVersion(
      'worker_version',
      {
        ...override({ accountId, compatibilityDate: '2026-01-01' }, workerVersionArgs),
        workerId: worker.id,
        compatibilityFlags: workerCompatibilityFlags,
        mainModule: workerMainModule,
        bindings: workerBindings,
        modules: workerModules,
      },
      { parent: this, dependsOn: [worker] }
    );

    const workerDeployment = new cloudflare.WorkersDeployment(
      'worker_deployment',
      {
        accountId,
        scriptName: workerName,
        strategy: 'percentage',
        annotations: workerDeploymentAnnotations,
        versions: [
          {
            percentage: workerDeploymentPercentage,
            versionId: workerVersion.id,
          },
        ],
      },
      { parent: this, dependsOn: [worker, workerVersion] }
    );

    this.bucketName = bucket.name;
    this.kvNamespaceId = kv.id;
    this.workerId = worker.id;
    this.workerVersionId = workerVersion.id;
    this.workerDeploymentId = workerDeployment.id;
    this.registerOutputs({
      bucketName: this.bucketName,
      kvNamespaceId: this.kvNamespaceId,
      workerId: this.workerId,
      workerVersionId: this.workerVersionId,
      workerDeploymentId: this.workerDeploymentId,
    });
  }
}

export const WvbRemoteProvider = WebviewBundleRemoteProvider;
