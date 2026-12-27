import Foundation

#if canImport(WebKit)
  import WebKit

  /// A `WKURLSchemeHandler` that serves WebviewBundle resources for a single
  /// scheme by routing requests to a UniFFI handler.
  @MainActor
  final class WebviewBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let handler: any WebviewBundleRequestHandler
    private let onError: (@Sendable (any Swift.Error) -> Void)?

    // Touched only on the main actor (WebKit start/stop and the completion all run there).
    private var activeTasks = Set<ObjectIdentifier>()

    nonisolated init(
      handler: any WebviewBundleRequestHandler,
      onError: (@Sendable (any Swift.Error) -> Void)? = nil
    ) {
      self.handler = handler
      self.onError = onError
      super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
      let id = ObjectIdentifier(urlSchemeTask)
      activeTasks.insert(id)

      let request = urlSchemeTask.request
      let method = HttpMethod.from(request.httpMethod)
      let uri = request.url?.absoluteString ?? ""
      let headers = request.allHTTPHeaderFields
      let body = request.httpBody
      let url = request.url ?? URL(string: "about:blank")!
      let handler = self.handler

      // Inherits the main actor; the `await` lets the FFI handler run off-main
      // (it is `nonisolated`) and resumes here back on the main actor.
      Task {
        do {
          let response = try await handler.handle(
            method: method, uri: uri, headers: headers, body: body)
          // Start, stop and every send below run on the main actor, and each send
          // follows this check without suspending, so a stopped task is never fed.
          guard self.activeTasks.contains(id) else { return }
          urlSchemeTask.didReceive(response.makeURLResponse(url: url))
          urlSchemeTask.didReceive(response.chunk())
          while !response.isDone(), let part = try await response.next() {
            guard self.activeTasks.contains(id) else { return }
            urlSchemeTask.didReceive(part)
          }
          guard self.activeTasks.remove(id) != nil else { return }
          urlSchemeTask.didFinish()
        } catch {
          guard self.activeTasks.remove(id) != nil else { return }
          self.onError?(error)
          urlSchemeTask.didFailWithError(error)
        }
      }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
      activeTasks.remove(ObjectIdentifier(urlSchemeTask))
    }
  }
#endif
