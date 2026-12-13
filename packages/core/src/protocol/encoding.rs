/// Returns whether a response body encoded with `content_encoding` is acceptable to a request,
/// according to its `Accept-Encoding` [field][1].
///
/// Pass `"identity"` for an unencoded body. All `Accept-Encoding` field lines are combined into
/// a single list.
///
/// [1]: https://www.rfc-editor.org/info/rfc9110/#section-12.5.3
pub fn is_encoding_acceptable(headers: &http::HeaderMap, content_encoding: &str) -> bool {
  let mut values = headers
    .get_all(http::header::ACCEPT_ENCODING)
    .iter()
    .peekable();
  // Without the field, any content coding is considered acceptable.
  if values.peek().is_none() {
    return true;
  }
  let directives: Vec<_> = values
    .flat_map(AcceptEncodingDirective::parse_from_header_value)
    .collect();
  is_acceptable(&directives, content_encoding)
}

fn is_acceptable(directives: &[AcceptEncodingDirective], content_encoding: &str) -> bool {
  let content_encoding = content_encoding.to_ascii_lowercase();
  // The first member wins when a coding is listed more than once.
  let lookup = |format: &str| {
    directives
      .iter()
      .find(|x| x.format == format)
      .map(|x| x.quality.unwrap_or(1.0) > 0.0)
  };
  lookup(&content_encoding)
    .or_else(|| lookup("*"))
    // `identity` is always acceptable unless excluded explicitly or via `*;q=0`.
    .unwrap_or(content_encoding == "identity")
}

#[derive(Debug, PartialEq)]
struct AcceptEncodingDirective {
  format: String,
  quality: Option<f32>,
}

impl AcceptEncodingDirective {
  #[cfg(test)]
  fn new(format: impl Into<String>, quality: Option<f32>) -> Self {
    Self {
      format: format.into(),
      quality,
    }
  }

  /// Parses one `Accept-Encoding` list [member][1]:
  ///
  /// Returns `None` for anything outside that grammar.
  ///
  /// [1]: https://www.rfc-editor.org/info/rfc9110/#section-12.5.3
  fn parse(value: &str) -> Option<Self> {
    let value = value.to_ascii_lowercase();
    let mut parts = value.split(';');

    let format = parts.next()?.trim();
    if !is_token(format) {
      return None;
    }
    let quality = match parts.next() {
      // No OWS is allowed between `q=` and the qvalue, so only the outer side is trimmed.
      Some(weight) => Some(Self::parse_quality(weight.trim().strip_prefix("q=")?)?),
      None => None,
    };
    if parts.next().is_some() {
      return None;
    }
    Some(Self {
      format: format.to_string(),
      quality,
    })
  }

  /// Parses an `Accept-Encoding` field value, a comma-separated [list][1] of members, in the
  /// order they appear.
  ///
  /// [1]: https://www.rfc-editor.org/info/rfc9110/#section-5.6.1
  fn parse_from_header_value(header_value: &http::HeaderValue) -> Vec<Self> {
    header_value
      .to_str()
      .unwrap_or_default()
      .split(',')
      .map(str::trim_ascii)
      .filter(|x| !x.is_empty())
      .filter_map(Self::parse)
      .collect()
  }

  /// Parses a [qvalue][1]
  ///
  /// [1]: https://www.rfc-editor.org/info/rfc9110/#section-12.4.2
  fn parse_quality(val: &str) -> Option<f32> {
    let (int, frac) = val.split_once('.').unwrap_or((val, ""));
    if frac.len() > 3 || !frac.bytes().all(|b| b.is_ascii_digit()) {
      return None;
    }
    match int {
      "0" => {
        let thousandths = format!("{frac:0<3}").parse::<u16>().ok()?;
        Some(f32::from(thousandths) / 1000.0)
      }
      "1" if frac.bytes().all(|b| b == b'0') => Some(1.0),
      _ => None,
    }
  }
}

fn is_token(value: &str) -> bool {
  !value.is_empty()
    && value
      .bytes()
      .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn parse() {
    assert_eq!(
      AcceptEncodingDirective::parse("gzip").unwrap(),
      AcceptEncodingDirective::new("gzip", None)
    );
    assert!(AcceptEncodingDirective::parse("gzip;q=").is_none());
    assert_eq!(
      AcceptEncodingDirective::parse("gzip;q=1.0").unwrap(),
      AcceptEncodingDirective::new("gzip", Some(1.0))
    );
    assert_eq!(
      AcceptEncodingDirective::parse("br; q=1").unwrap(),
      AcceptEncodingDirective::new("br", Some(1.0))
    );
    assert_eq!(
      AcceptEncodingDirective::parse("br; q=0.5").unwrap(),
      AcceptEncodingDirective::new("br", Some(0.5))
    );
    assert!(AcceptEncodingDirective::parse("br; q=NaN").is_none());
    assert!(AcceptEncodingDirective::parse(";q=1.0").is_none());
    assert!(AcceptEncodingDirective::parse(";q=1.0").is_none());
  }

  fn parse_header(value: &[u8]) -> Vec<AcceptEncodingDirective> {
    AcceptEncodingDirective::parse_from_header_value(&http::HeaderValue::from_bytes(value).unwrap())
  }

  #[test]
  fn parse_from_header_value() {
    assert_eq!(
      parse_header(b"gzip, deflate, br, zstd"),
      vec![
        AcceptEncodingDirective::new("gzip", None),
        AcceptEncodingDirective::new("deflate", None),
        AcceptEncodingDirective::new("br", None),
        AcceptEncodingDirective::new("zstd", None),
      ]
    );
    assert_eq!(
      parse_header(b"identity;q=1, *;q=0"),
      vec![
        AcceptEncodingDirective::new("identity", Some(1.0)),
        AcceptEncodingDirective::new("*", Some(0.0)),
      ]
    );
    assert_eq!(
      parse_header(b"Gzip;Q=0.5,\tBR ;q=1"),
      vec![
        AcceptEncodingDirective::new("gzip", Some(0.5)),
        AcceptEncodingDirective::new("br", Some(1.0)),
      ]
    );
  }

  #[test]
  fn parse_from_header_value_ignores_empty_elements() {
    assert_eq!(
      parse_header(b", gzip, , br,"),
      vec![
        AcceptEncodingDirective::new("gzip", None),
        AcceptEncodingDirective::new("br", None),
      ]
    );
    assert!(parse_header(b"").is_empty());
    assert!(parse_header(b" , ,").is_empty());
  }

  #[test]
  fn parse_from_header_value_skips_malformed_members() {
    assert_eq!(
      parse_header(b"gzip;q=, br, zstd;q=2, deflate;foo=bar, *;q=0.1"),
      vec![
        AcceptEncodingDirective::new("br", None),
        AcceptEncodingDirective::new("*", Some(0.1)),
      ]
    );
    // obs-text is not visible ASCII.
    assert!(parse_header(b"gzip, \x80br").is_empty());
  }

  fn headers(values: &[&str]) -> http::HeaderMap {
    let mut map = http::HeaderMap::new();
    for value in values {
      map.append(
        http::header::ACCEPT_ENCODING,
        http::HeaderValue::from_str(value).unwrap(),
      );
    }
    map
  }

  #[test]
  fn acceptable_without_field() {
    let map = headers(&[]);
    assert!(is_encoding_acceptable(&map, "gzip"));
    assert!(is_encoding_acceptable(&map, "identity"));
  }

  #[test]
  fn acceptable_with_empty_field() {
    let map = headers(&[""]);
    assert!(is_encoding_acceptable(&map, "identity"));
    assert!(!is_encoding_acceptable(&map, "gzip"));
  }

  #[test]
  fn acceptable_explicit_coding() {
    let map = headers(&["gzip, br;q=0.5, zstd;q=0"]);
    assert!(is_encoding_acceptable(&map, "gzip"));
    assert!(is_encoding_acceptable(&map, "br"));
    assert!(!is_encoding_acceptable(&map, "zstd"));
    assert!(!is_encoding_acceptable(&map, "deflate"));
    assert!(is_encoding_acceptable(&map, "identity"));
  }

  #[test]
  fn acceptable_is_case_insensitive() {
    let map = headers(&["GZip"]);
    assert!(is_encoding_acceptable(&map, "gzip"));
    assert!(is_encoding_acceptable(&map, "GZIP"));
  }

  #[test]
  fn acceptable_wildcard() {
    let map = headers(&["*;q=0.1, br;q=0"]);
    assert!(is_encoding_acceptable(&map, "gzip"));
    assert!(!is_encoding_acceptable(&map, "br"));
    assert!(is_encoding_acceptable(&map, "identity"));

    let map = headers(&["gzip, *;q=0"]);
    assert!(is_encoding_acceptable(&map, "gzip"));
    assert!(!is_encoding_acceptable(&map, "br"));
    assert!(!is_encoding_acceptable(&map, "identity"));
  }

  #[test]
  fn acceptable_identity_exclusion() {
    assert!(!is_encoding_acceptable(
      &headers(&["identity;q=0"]),
      "identity"
    ));
    assert!(is_encoding_acceptable(
      &headers(&["identity, *;q=0"]),
      "identity"
    ));
  }

  #[test]
  fn acceptable_combines_field_lines() {
    let map = headers(&["gzip;q=0", "br"]);
    assert!(!is_encoding_acceptable(&map, "gzip"));
    assert!(is_encoding_acceptable(&map, "br"));
  }

  #[test]
  fn acceptable_first_duplicate_wins() {
    assert!(!is_encoding_acceptable(
      &headers(&["gzip;q=0, gzip"]),
      "gzip"
    ));
    assert!(is_encoding_acceptable(
      &headers(&["gzip, gzip;q=0"]),
      "gzip"
    ));
  }
}
