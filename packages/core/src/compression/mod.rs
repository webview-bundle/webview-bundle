use minicbor::encode;
use minicbor::{Decoder, Encoder, decode};

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Compression {
  No = 0,
  Lz4 = 1,
}

impl Compression {
  const fn to_u8(self) -> u8 {
    match self {
      Self::No => 0,
      Self::Lz4 => 1,
    }
  }

  const fn from_u8(value: u8) -> Option<Self> {
    match value {
      0 => Some(Self::No),
      1 => Some(Self::Lz4),
      _ => None,
    }
  }
}

impl<C> minicbor::Encode<C> for Compression {
  fn encode<W: encode::Write>(
    &self,
    e: &mut Encoder<W>,
    _ctx: &mut C,
  ) -> Result<(), encode::Error<W::Error>> {
    e.u8(self.to_u8())?;
    Ok(())
  }
}

impl<'b, C> minicbor::Decode<'b, C> for Compression {
  fn decode(d: &mut Decoder<'b>, _ctx: &mut C) -> Result<Self, decode::Error> {
    let position = d.position();
    let value = d.u8()?;
    Self::from_u8(value).ok_or_else(|| {
      decode::Error::message(format!("unsupported compression: {value}")).at(position)
    })
  }
}
