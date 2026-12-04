use looksy_core::{CoordinateSystemV1, KeyDefV1, KeyboardLayoutV1};

#[test]
fn v1_coordinate_system_requires_unit_square() {
    let bad = CoordinateSystemV1 {
        space: "normalized_top_left".to_string(),
        min: -0.1,
        max: 1.1,
    };
    assert!(bad.validate().is_err());

    let good = CoordinateSystemV1::normalized_top_left();
    assert!(good.validate().is_ok());
}

#[test]
fn layout_with_non_unit_bounds_rejected() {
    let layout = KeyboardLayoutV1 {
        schema_version: 1,
        layout_id: "x".to_string(),
        layout_version: 1,
        coordinate_system: CoordinateSystemV1 {
            space: "normalized_top_left".to_string(),
            min: 0.0,
            max: 2.0,
        },
        keys: vec![KeyDefV1 {
            id: "a".to_string(),
            label: "A".to_string(),
            x: 0.5,
            y: 0.5,
            width: 0.1,
            height: 0.1,
        }],
    };
    assert!(layout.validate().is_err());
}
